const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    MessageFlags
} = require("discord.js");
const TicketRepository = require("../../database/repositories/TicketRepository");
const TicketManager = require("../../managers/TicketManager");
const GroqTranslationService = require("../../services/GroqTranslationService");
const AiProviderManager = require("../../ai/AiProviderManager");
const LogManager = require("../../managers/LogManager");
const LogTypes = require("../../managers/LogTypes");
const ui = require("../../utils/ui");
const { component } = require("../../utils/emojis");

const isStaff = TicketManager.isStaff;

// Evita dois tickets quando o botão é clicado duas vezes rápido (a checagem de "já tem ticket" é assíncrona).
const opening = new Set();

const userTarget = id => ({ id, tag: `<@${id}>`, username: `<@${id}>` });

function ticketActionRow(state, translationAvailable = false) {
    const row = new ActionRowBuilder();
    if (state === "open") {
        row.addComponents(
            new ButtonBuilder().setCustomId("ticket_claim").setLabel("Assumir").setEmoji(component("shield")).setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId("ticket_close").setLabel("Fechar").setEmoji(component("lock")).setStyle(ButtonStyle.Danger)
        );
        if (translationAvailable) {
            row.addComponents(
                new ButtonBuilder().setCustomId("ticket_translate_setup").setLabel("Idiomas").setEmoji("🌐").setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId("ticket_translate_disable").setLabel("Parar tradução").setStyle(ButtonStyle.Secondary)
            );
        }
    } else {
        row.addComponents(
            new ButtonBuilder().setCustomId("ticket_reopen").setLabel("Reabrir").setEmoji(component("unlock")).setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId("ticket_delete").setLabel("Deletar").setEmoji(component("purge")).setStyle(ButtonStyle.Danger)
        );
    }
    return row;
}

async function getTranslatableTicket(interaction) {
    const ticket = await TicketRepository.getByThread(interaction.channel.id);
    if (!ticket) return { error: "Este canal não é um ticket." };
    const config = await TicketRepository.getConfig(interaction.guild.id);
    if (!config.ticket_translate_enabled) return { error: "A administração deste servidor desativou a tradução nos tickets." };
    if (ticket.status !== "open") return { error: "A tradução só pode ser configurada em tickets abertos." };
    if (ticket.user_id !== interaction.user.id && !isStaff(interaction.member, config)) {
        return { error: "Só quem abriu o ticket ou a equipe de suporte pode configurar a tradução." };
    }
    return { ticket, config };
}

// Fechamento compartilhado entre o botão e o comando /ticket fechar. O chamador já validou permissões.
async function closeTicket(interaction, ticket) {
    const { guild, channel } = interaction;
    if (ticket.status === "closed") {
        return ui.caution(interaction, "Este ticket já está fechado.", "Ticket já fechado");
    }
    await TicketRepository.close(channel.id, interaction.user.id);
    const paddedNumber = String(ticket.number).padStart(4, "0");
    await LogManager.send({
        type: LogTypes.TICKET_CLOSE,
        guild,
        target: userTarget(ticket.user_id),
        executor: interaction.user,
        extra: { number: paddedNumber }
    });
    await ui.respond(interaction, ui.panel({
        color: ui.COLORS.neutral,
        emoji: "lock",
        title: `Ticket #${paddedNumber} fechado`,
        description: `Fechado por ${interaction.user}.\nA equipe pode reabri-lo pelos botões abaixo.`,
        source: interaction
    }), { components: [ticketActionRow("closed")] });
    await TicketManager.applyClosed(channel, ticket);
    await TicketManager.sendTicketTranscript({
        guild,
        channel,
        ticket,
        user: await interaction.client.users.fetch(ticket.user_id).catch(() => null)
    });
}

module.exports = {
    ticketActionRow,
    closeTicket,

    async execute(interaction) {
        if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;
        if (!interaction.customId.startsWith("ticket_")) return;

        const { customId, guild } = interaction;

        if (customId === "ticket_translate_setup") {
            const result = await getTranslatableTicket(interaction);
            if (result.error) return ui.caution(interaction, result.error, "Tradução nos tickets");
            if (!(await AiProviderManager.isAvailable(guild.id, "ticket_translation"))) {
                return ui.caution(
                    interaction,
                    "A IA do servidor está desativada ou não há uma API de tradução nos tickets disponível em `/config` → Inteligência Artificial.",
                    "API indisponível"
                );
            }

            const selector = new StringSelectMenuBuilder()
                .setCustomId("ticket_translate_languages")
                .setPlaceholder("Selecione exatamente dois idiomas")
                .setMinValues(2)
                .setMaxValues(2)
                .addOptions(GroqTranslationService.LANGUAGES.map(language => ({
                    label: language.name,
                    value: language.code,
                    description: language.code
                })));
            return interaction.reply({
                content: "Escolha os dois idiomas que serão traduzidos automaticamente neste ticket. As mensagens serão enviadas ao provedor de IA configurado pelo servidor.",
                components: [new ActionRowBuilder().addComponents(selector)],
                flags: MessageFlags.Ephemeral
            });
        }

        if (customId === "ticket_translate_languages") {
            const result = await getTranslatableTicket(interaction);
            if (result.error) {
                return interaction.update({ content: result.error, components: [] });
            }
            if (!(await AiProviderManager.isAvailable(guild.id, "ticket_translation"))) {
                return interaction.update({
                    content: "A IA do servidor está desativada ou não há uma API de tradução nos tickets disponível.",
                    components: []
                });
            }

            try {
                await TicketRepository.setTranslationLanguages(
                    interaction.channel.id,
                    interaction.values[0],
                    interaction.values[1]
                );
            } catch (error) {
                return interaction.update({
                    content: error.message || "Não consegui salvar esse par de idiomas.",
                    components: []
                });
            }

            const source = GroqTranslationService.getLanguage(interaction.values[0]);
            const target = GroqTranslationService.getLanguage(interaction.values[1]);
            return interaction.update({
                content: `Tradução ativada neste ticket: **${source.name} ↔ ${target.name}**. As mensagens originais serão mantidas.`,
                components: []
            });
        }

        if (customId === "ticket_translate_disable") {
            const ticket = await TicketRepository.getByThread(interaction.channel.id);
            if (!ticket) return ui.caution(interaction, "Este canal não é um ticket.", "Ticket");
            const config = await TicketRepository.getConfig(guild.id);
            if (ticket.user_id !== interaction.user.id && !isStaff(interaction.member, config)) {
                return ui.caution(interaction, "Só quem abriu o ticket ou a equipe de suporte pode desativar a tradução.", "Sem permissão");
            }
            await TicketRepository.disableTranslation(interaction.channel.id);
            return ui.respond(interaction, {
                content: "A tradução automática foi desativada neste ticket.",
                allowedMentions: { parse: [] }
            }, { ephemeral: true });
        }

        /* ABRIR TICKET */
        if (customId === "ticket_open" || customId === "ticket_open_select") {
            const reason = customId === "ticket_open_select" ? interaction.values[0] : "Suporte geral";
            if (typeof reason !== "string" || !reason.trim() || reason.length > 100) {
                return ui.caution(interaction, "A opção selecionada é inválida. Peça à equipe para publicar o painel novamente.", "Opção inválida");
            }
            const config = await TicketRepository.getConfig(guild.id);
            if (!TicketRepository.isConfigured(config)) {
                return ui.caution(interaction, "O sistema de tickets não está configurado neste servidor.", "Tickets indisponíveis");
            }

            const lockKey = `${guild.id}:${interaction.user.id}`;
            if (opening.has(lockKey)) {
                return ui.caution(interaction, "Seu ticket já está sendo criado. Aguarde um instante.", "Aguarde");
            }
            opening.add(lockKey);

            try {
            const existing = await TicketRepository.getOpenByUser(guild.id, interaction.user.id);
            if (existing) {
                return ui.caution(interaction, `Você já tem um ticket aberto: <#${existing.thread_id}>`, "Ticket já aberto");
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const number = await TicketRepository.nextNumber(guild.id);
            const paddedNumber = String(number).padStart(4, "0");

            const created = await TicketManager.createTicketContainer({ guild, config, user: interaction.user, paddedNumber });
            if (!created.ok) {
                return ui.respond(interaction, ui.error(created.message, "Ticket não criado", interaction));
            }
            const ticketChannel = created.channel;

            await TicketRepository.createTicket({
                guildId: guild.id,
                number,
                threadId: ticketChannel.id,
                parentChannelId: created.parentId,
                userId: interaction.user.id,
                reason
            });

            const welcomeEmbed = ui.panel({
                color: ui.COLORS.info,
                emoji: "ticket",
                title: `Ticket #${paddedNumber}`,
                description:
                    `Olá ${interaction.user}! **Motivo:** ${reason}\nDescreva sua solicitação com o máximo de detalhes.\n` +
                    `A equipe de suporte foi notificada${config.support_role_id ? ` (<@&${config.support_role_id}>)` : ""} e vai te atender em breve.` +
                    (config.ai_enabled && config.ai_auto_reply ? "\n🤖 Enquanto isso, a IA da Nina pode tentar te ajudar. Se precisar de uma pessoa, é só pedir." : ""),
                thumbnail: interaction.user.displayAvatarURL({ size: 128 }),
                fields: [
                    ui.field("user", "Aberto por", `${interaction.user}`),
                    ui.field("calendar", "Abertura", ui.ts(Date.now(), "f"))
                ],
                source: interaction
            });

            await ticketChannel.send({
                content: config.support_role_id ? `<@&${config.support_role_id}>` : undefined,
                embeds: [welcomeEmbed],
                components: [ticketActionRow("open", !!config.ticket_translate_enabled)],
                allowedMentions: { roles: config.support_role_id ? [config.support_role_id] : [] }
            });

            await LogManager.send({
                type: LogTypes.TICKET_CREATE,
                guild,
                target: interaction.user,
                channel: ticketChannel,
                extra: { number: paddedNumber }
            });

            return ui.respond(interaction, ui.success(`Seu ticket foi criado: <#${ticketChannel.id}>`, "Ticket criado", interaction));
            } finally {
                opening.delete(lockKey);
            }
        }

        /* ASSUMIR TICKET */
        if (customId === "ticket_claim") {
            const ticket = await TicketRepository.getByThread(interaction.channel.id);
            if (!ticket) return ui.caution(interaction, "Este canal não é um ticket.", "Não é um ticket");
            const config = await TicketRepository.getConfig(guild.id);
            if (!isStaff(interaction.member, config)) {
                return ui.caution(interaction, "Só a equipe de suporte pode assumir tickets.", "Sem permissão");
            }
            await TicketRepository.claim(interaction.channel.id, interaction.user.id);
            await TicketRepository.setAiActive(interaction.channel.id, 0);
            return ui.respond(interaction, ui.panel({
                color: ui.COLORS.success,
                emoji: "shield",
                title: "Ticket assumido",
                description: `${interaction.user} vai cuidar deste atendimento.`,
                source: interaction
            }));
        }

        /* FECHAR TICKET */
        if (customId === "ticket_close") {
            const ticket = await TicketRepository.getByThread(interaction.channel.id);
            if (!ticket) return ui.caution(interaction, "Este canal não é um ticket.", "Não é um ticket");
            const config = await TicketRepository.getConfig(guild.id);
            const isOwner = ticket.user_id === interaction.user.id;
            if (!isOwner && !isStaff(interaction.member, config)) {
                return ui.caution(interaction, "Só quem abriu o ticket ou a equipe de suporte pode fechá-lo.", "Sem permissão");
            }
            await interaction.deferReply();
            return closeTicket(interaction, ticket);
        }

        if (customId.startsWith("ticket_rate:")) {
            const [, threadId, rawRating] = interaction.customId.split(":");
            const rating = Number(rawRating);
            if (!threadId || !Number.isInteger(rating) || rating < 1 || rating > 5) {
                return ui.caution(interaction, "Avaliação inválida.", "Ticket");
            }
            // Só quem abriu o ticket pode avaliar, e só um ticket que existe.
            const rated = await TicketRepository.getByThread(threadId);
            if (!rated || rated.user_id !== interaction.user.id) {
                return ui.caution(interaction, "Você não pode avaliar este ticket.", "Ticket");
            }
            await TicketRepository.setRating(threadId, rating);
            return interaction.update({
                content: `⭐ Avaliação registrada: **${rating}/5**. Obrigado!`,
                components: []
            });
        }

        /* REABRIR TICKET */
        if (customId === "ticket_reopen") {
            const ticket = await TicketRepository.getByThread(interaction.channel.id);
            if (!ticket) return ui.caution(interaction, "Este canal não é um ticket.", "Não é um ticket");
            const config = await TicketRepository.getConfig(guild.id);
            if (!isStaff(interaction.member, config)) {
                return ui.caution(interaction, "Só a equipe de suporte pode reabrir tickets.", "Sem permissão");
            }
            await TicketManager.applyReopened(interaction.channel, ticket);
            await TicketRepository.reopen(interaction.channel.id);
            const paddedNumber = String(ticket.number).padStart(4, "0");
            await LogManager.send({
                type: LogTypes.TICKET_REOPEN,
                guild,
                target: userTarget(ticket.user_id),
                executor: interaction.user,
                extra: { number: paddedNumber }
            });
            return ui.respond(interaction, ui.panel({
                color: ui.COLORS.success,
                emoji: "unlock",
                title: `Ticket #${paddedNumber} reaberto`,
                description: `Reaberto por ${interaction.user}.`,
                source: interaction
            }), { components: [ticketActionRow("open", !!config.ticket_translate_enabled)] });
        }

        /* DELETAR TICKET */
        if (customId === "ticket_delete") {
            const ticket = await TicketRepository.getByThread(interaction.channel.id);
            if (!ticket) return ui.caution(interaction, "Este canal não é um ticket.", "Não é um ticket");
            const config = await TicketRepository.getConfig(guild.id);
            if (!isStaff(interaction.member, config)) {
                return ui.caution(interaction, "Só a equipe de suporte pode deletar tickets.", "Sem permissão");
            }
            const paddedNumber = String(ticket.number).padStart(4, "0");
            await LogManager.send({
                type: LogTypes.TICKET_DELETE,
                guild,
                target: userTarget(ticket.user_id),
                executor: interaction.user,
                extra: { number: paddedNumber }
            });
            await TicketRepository.markDeleted(interaction.channel.id, interaction.user.id);
            await ui.respond(interaction, ui.panel({
                color: ui.COLORS.error,
                emoji: "purge",
                title: "Deletando ticket...",
                description: `Este ${interaction.channel.isThread?.() ? "tópico" : "canal"} será removido em instantes.`,
                source: interaction
            }));
            await interaction.channel.delete().catch(() => null);
            return;
        }
    }
};
