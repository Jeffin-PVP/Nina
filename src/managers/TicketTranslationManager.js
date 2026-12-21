const TicketRepository = require("../database/repositories/TicketRepository");
const GuildRepository = require("../database/repositories/GuildRepository");
const AiProviderManager = require("../ai/AiProviderManager");
const GroqTranslationService = require("../services/GroqTranslationService");

const MAX_ACTIVE_TRANSLATIONS = 2;
const MAX_QUEUED_TRANSLATIONS = 100;
const MAX_SEEN_MESSAGES = 2000;
const MAX_MESSAGE_LENGTH = 1800;
const queue = [];
const seenMessages = new Set();
let activeTranslations = 0;
const warnedUnavailableGuilds = new Set();

function splitMessage(value) {
    const characters = Array.from(value);
    const chunks = [];

    while (characters.length) {
        let splitAt = 0;
        let units = 0;
        while (splitAt < characters.length && units + characters[splitAt].length <= MAX_MESSAGE_LENGTH) {
            units += characters[splitAt].length;
            splitAt++;
        }
        if (splitAt === characters.length) {
            chunks.push(characters.join(""));
            break;
        }

        for (let index = splitAt; index > Math.floor(splitAt * 0.7); index--) {
            if (/\s/.test(characters[index - 1])) {
                splitAt = index;
                break;
            }
        }
        chunks.push(characters.splice(0, splitAt).join(""));
    }

    return chunks;
}

function rememberMessage(messageId) {
    if (seenMessages.has(messageId)) return false;
    seenMessages.add(messageId);

    if (seenMessages.size > MAX_SEEN_MESSAGES) {
        seenMessages.delete(seenMessages.values().next().value);
    }
    return true;
}

async function translateAndSend(message) {
    const [ticket, config] = await Promise.all([
        TicketRepository.getByThread(message.channelId),
        TicketRepository.getConfig(message.guild.id)
    ]);
    if (
        !ticket ||
        ticket.status !== "open" ||
        !ticket.ticket_translate_enabled ||
        !config.ticket_translate_enabled
    ) return;

    const translation = await GroqTranslationService.translateForPair(
        message.content,
        ticket.ticket_translate_language_1,
        ticket.ticket_translate_language_2,
        { guildId: message.guild.id, feature: "ticket_translation" }
    );
    if (!translation) return;

    const [latestTicket, latestConfig] = await Promise.all([
        TicketRepository.getByThread(message.channelId),
        TicketRepository.getConfig(message.guild.id)
    ]);
    if (
        !latestTicket ||
        latestTicket.status !== "open" ||
        !latestTicket.ticket_translate_enabled ||
        !latestConfig.ticket_translate_enabled ||
        latestTicket.ticket_translate_language_1 !== ticket.ticket_translate_language_1 ||
        latestTicket.ticket_translate_language_2 !== ticket.ticket_translate_language_2
    ) return;

    const source = GroqTranslationService.getLanguage(translation.detectedSourceLanguage);
    const targetCode = [ticket.ticket_translate_language_1, ticket.ticket_translate_language_2]
        .find(code => GroqTranslationService.normalizeLanguageCode(code) !== translation.detectedSourceLanguage);
    const target = GroqTranslationService.getLanguage(targetCode);
    if (!source || !target) throw new Error("Não foi possível resolver os idiomas configurados para o ticket.");

    const output = `🌐 **Tradução (${source.name} → ${target.name}):**\n${translation.translatedText}`;
    for (const chunk of splitMessage(output)) {
        await message.channel.send({
            content: chunk,
            allowedMentions: { parse: [] }
        });
    }
}

function drainQueue() {
    while (activeTranslations < MAX_ACTIVE_TRANSLATIONS && queue.length) {
        const message = queue.shift();
        activeTranslations++;
        translateAndSend(message)
            .catch(error => {
                console.error(
                    `[Ticket Translate] Falha em ${message.guild.id}/${message.channelId}:`,
                    error.message
                );
            })
            .finally(() => {
                activeTranslations--;
                drainQueue();
            });
    }
}

async function handleMessage(message) {
    if (!message.guild || message.author?.bot || message.webhookId || message.system) return;
    if (typeof message.content !== "string" || !message.content.trim()) return;

    const ticket = await TicketRepository.getByThread(message.channelId);
    if (!ticket || ticket.status !== "open" || !ticket.ticket_translate_enabled) return;

    const config = await TicketRepository.getConfig(message.guild.id);
    if (!config.ticket_translate_enabled) return;

    const prefix = await GuildRepository.getPrefix(message.guild.id);
    if (prefix && message.content.trimStart().startsWith(prefix)) return;

    if (!(await AiProviderManager.isAvailable(message.guild.id, "ticket_translation"))) {
        if (!warnedUnavailableGuilds.has(message.guild.id)) {
            console.error(`[Ticket Translate] API indisponível ou IA desativada no servidor ${message.guild.id}.`);
            warnedUnavailableGuilds.add(message.guild.id);
        }
        return;
    }
    warnedUnavailableGuilds.delete(message.guild.id);

    if (queue.length >= MAX_QUEUED_TRANSLATIONS) {
        console.warn("[Ticket Translate] Fila cheia; tradução ignorada para evitar acúmulo.");
        return;
    }
    if (!rememberMessage(message.id)) return;

    queue.push(message);
    drainQueue();
}

module.exports = { handleMessage, splitMessage };
