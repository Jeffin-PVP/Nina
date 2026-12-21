const { EmbedBuilder } = require("discord.js");
const GlobalTranslateRepository = require("../database/repositories/GlobalTranslateRepository");
const GuildRepository = require("../database/repositories/GuildRepository");
const TicketRepository = require("../database/repositories/TicketRepository");
const AiProviderManager = require("../ai/AiProviderManager");
const GroqTranslationService = require("../services/GroqTranslationService");

const MAX_ACTIVE_TRANSLATIONS = 2;
const MAX_QUEUED_TRANSLATIONS = 100;
const MAX_SEEN_MESSAGES = 2000;
const COLOR = 0xf569ff;
const queue = [];
const seenMessages = new Set();
let activeTranslations = 0;
let warnedMissingApiKey = false;

function chunkText(value, limit = 1024) {
    const characters = Array.from(value);
    const chunks = [];

    while (characters.length > limit) {
        let splitAt = limit;
        for (let index = limit; index > Math.floor(limit * 0.7); index--) {
            if (/\s/.test(characters[index - 1])) {
                splitAt = index;
                break;
            }
        }
        chunks.push(characters.splice(0, splitAt).join(""));
    }

    if (characters.length) chunks.push(characters.join(""));
    return chunks.length ? chunks : ["—"];
}

function addTextFields(embed, title, value, maxLength = 3000) {
    const characters = Array.from(value);
    const content = characters.length > maxLength
        ? `${characters.slice(0, maxLength - 1).join("")}…`
        : value;
    const chunks = chunkText(content);
    chunks.forEach((chunk, index) => {
        embed.addFields({
            name: chunks.length === 1 ? title : `${title} (${index + 1}/${chunks.length})`,
            value: chunk
        });
    });
}

function buildEmbed(message, config, translation) {
    const source = GroqTranslationService.getLanguage(translation.detectedSourceLanguage);
    const configuredLanguages = [config.language_1, config.language_2];
    const targetCode = configuredLanguages.find(code =>
        GroqTranslationService.normalizeLanguageCode(code) !== translation.detectedSourceLanguage
    );
    const target = GroqTranslationService.getLanguage(targetCode);

    if (!source || !target) {
        throw new Error("Não foi possível resolver os idiomas detectado e de destino.");
    }

    const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`${source.flag} ${source.name} → ${target.flag} ${target.name}`)
        .setFooter({ text: "Nina Global Translate" });

    addTextFields(embed, "Original", message.content, 2000);
    addTextFields(embed, "Tradução", translation.translatedText, 3000);
    return embed;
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
    const currentConfig = await GlobalTranslateRepository.get(message.guild.id, message.channelId);
    if (!currentConfig || !currentConfig.enabled) return;
    if (await TicketRepository.getByThread(message.channelId)) return;

    const translation = await GroqTranslationService.translateForPair(
        message.content,
        currentConfig.language_1,
        currentConfig.language_2,
        { guildId: message.guild.id, feature: "translation" }
    );
    if (!translation) return;

    const latestConfig = await GlobalTranslateRepository.get(message.guild.id, message.channelId);
    if (
        !latestConfig?.enabled ||
        latestConfig.language_1 !== currentConfig.language_1 ||
        latestConfig.language_2 !== currentConfig.language_2
    ) return;

    await message.channel.send({
        embeds: [buildEmbed(message, latestConfig, translation)],
        allowedMentions: { parse: [] }
    });
}

function drainQueue() {
    while (activeTranslations < MAX_ACTIVE_TRANSLATIONS && queue.length) {
        const task = queue.shift();
        activeTranslations++;
        translateAndSend(task.message)
            .catch(error => {
                console.error(
                    `[Global Translate] Falha em ${task.message.guild.id}/${task.message.channelId}:`,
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

    const config = await GlobalTranslateRepository.get(message.guild.id, message.channelId);
    if (!config || !config.enabled) return;
    if (await TicketRepository.getByThread(message.channelId)) return;

    const prefix = await GuildRepository.getPrefix(message.guild.id);
    if (prefix && message.content.trimStart().startsWith(prefix)) return;

    if (!(await AiProviderManager.isAvailable(message.guild.id, "translation"))) {
        if (!warnedMissingApiKey) {
            console.error("[Global Translate] A função de tradução não tem uma API disponível ou a IA está desativada neste servidor.");
            warnedMissingApiKey = true;
        }
        return;
    }
    warnedMissingApiKey = false;

    if (queue.length >= MAX_QUEUED_TRANSLATIONS) {
        console.warn("[Global Translate] Fila cheia; tradução ignorada para evitar acúmulo.");
        return;
    }
    if (!rememberMessage(message.id)) return;

    queue.push({ message });
    drainQueue();
}

module.exports = {
    COLOR,
    handleMessage,
    buildEmbed,
    chunkText
};
