const {
    SlashCommandBuilder,
    ChannelType,
    PermissionFlagsBits
} = require("discord.js");

const ui = require("../../utils/ui");
const AnnouncementManager = require("../../managers/AnnouncementManager");
const AnnouncementRepository = require("../../database/repositories/AnnouncementRepository");

const RECURRENCE_CHOICES = [
    { name: "Uma vez", value: "once" },
    { name: "A cada 24 horas", value: "daily" },
    { name: "A cada 7 dias", value: "weekly" }
];
const TIME_UNIT_CHOICES = [
    { name: "Minutos", value: "minutes" },
    { name: "Horas", value: "hours" },
    { name: "Dias", value: "days" }
];

function isAdmin(interaction) {
    return interaction.inGuild() && interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
}

function timeText(timestamp) {
    return `<t:${Math.floor(timestamp / 1000)}:F>`;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("anuncio")
        .setDescription("Agenda e gerencia anúncios do servidor.")
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand(sub => sub
            .setName("agendar")
            .setDescription("Agenda uma mensagem para um canal.")
            .addChannelOption(option => option
                .setName("canal")
                .setDescription("Canal onde o anúncio será publicado.")
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(true))
            .addStringOption(option => option
                .setName("mensagem")
                .setDescription("Texto do anúncio (menções não serão notificadas).")
                .setMaxLength(2000)
                .setRequired(true))
            .addIntegerOption(option => option
                .setName("em")
                .setDescription("Quanto tempo falta para publicar? (máximo: 366 dias)")
                .setMinValue(1)
                .setMaxValue(525600)
                .setRequired(true))
            .addStringOption(option => option
                .setName("unidade")
                .setDescription("Unidade de tempo até a publicação.")
                .addChoices(...TIME_UNIT_CHOICES)
                .setRequired(true))
            .addStringOption(option => option
                .setName("repeticao")
                .setDescription("Opcional: repetir a cada 24 horas ou 7 dias.")
                .addChoices(...RECURRENCE_CHOICES)
                .setRequired(false)))
        .addSubcommand(sub => sub
            .setName("listar")
            .setDescription("Lista anúncios agendados ou com falha."))
        .addSubcommand(sub => sub
            .setName("cancelar")
            .setDescription("Cancela um anúncio ainda não enviado.")
            .addIntegerOption(option => option
                .setName("id")
                .setDescription("ID mostrado em /anuncio listar.")
                .setMinValue(1)
                .setRequired(true))),

    async execute(interaction) {
        if (!isAdmin(interaction)) {
            return ui.caution(interaction, "Você precisa da permissão **Gerenciar Servidor** para gerenciar anúncios.", "Sem permissão");
        }

        const subcommand = interaction.options.getSubcommand();
        const guild = interaction.guild;

        if (subcommand === "agendar") {
            const channel = interaction.options.getChannel("canal", true);
            const problem = AnnouncementManager.channelProblem(channel, guild);
            if (problem) return ui.caution(interaction, problem, "Canal inválido");

            const content = interaction.options.getString("mensagem", true).trim();
            if (!content) return ui.caution(interaction, "A mensagem do anúncio não pode ficar vazia.", "Mensagem vazia");

            let scheduledAt;
            try {
                scheduledAt = AnnouncementManager.calculateScheduledAt(
                    interaction.options.getInteger("em", true),
                    interaction.options.getString("unidade", true)
                );
            } catch (error) {
                return ui.caution(interaction, error.message, "Prazo inválido");
            }

            const recurrence = interaction.options.getString("repeticao") || "once";
            const announcement = await AnnouncementRepository.create({
                guildId: guild.id,
                channelId: channel.id,
                createdBy: interaction.user.id,
                content,
                scheduledAt,
                recurrence
            });
            const recurrenceLabel = RECURRENCE_CHOICES.find(choice => choice.value === recurrence)?.name || "Uma vez";
            return ui.respond(interaction, ui.success(
                `**ID:** \`${announcement.id}\`\n**Canal:** ${channel}\n**Quando:** ${timeText(announcement.scheduled_at)}\n**Repetição:** ${recurrenceLabel}\n\n**Prévia**\n${ui.clip(content, 900)}`,
                "Anúncio agendado",
                interaction
            ), { ephemeral: true });
        }

        if (subcommand === "listar") {
            const announcements = await AnnouncementRepository.listPending(guild.id, 10);
            if (!announcements.length) {
                return ui.nothing(interaction, "Não há anúncios agendados ou com falha neste servidor.", "Sem anúncios");
            }
            const description = announcements.map(item => {
                const status = item.status === "failed" ? "⚠️ Falhou" : "🕒 Agendado";
                const recurrence = RECURRENCE_CHOICES.find(choice => choice.value === item.recurrence)?.name || "Uma vez";
                const error = item.last_error ? `\n┗ Erro: ${ui.clip(item.last_error, 180)}` : "";
                return `**#${item.id}** · ${status} · <#${item.channel_id}>\n${timeText(item.scheduled_at)} · ${recurrence}\n${ui.clip(item.content, 180)}${error}`;
            }).join("\n\n");
            return ui.respond(interaction, ui.panel({
                color: ui.COLORS.info,
                emoji: "ui_date",
                title: "Anúncios agendados",
                description: ui.clip(description, 4000),
                source: interaction
            }), { ephemeral: true });
        }

        if (subcommand === "cancelar") {
            const id = interaction.options.getInteger("id", true);
            const cancelled = await AnnouncementRepository.cancel(guild.id, id);
            if (!cancelled) {
                return ui.caution(interaction, "Não encontrei esse anúncio pendente. Ele pode já ter sido enviado, cancelado ou pertencer a outro servidor.", "Anúncio não encontrado");
            }
            return ui.ok(interaction, `O anúncio **#${id}** foi cancelado.`, "Anúncio cancelado");
        }
    }
};
