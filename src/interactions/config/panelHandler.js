const { E } = require("../../config/emojiRegistry");
const {
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags,
    PermissionFlagsBits,
    ChannelType
} = require("discord.js");

const ConfigPanelManager = require("../../managers/ConfigPanelManager");
const GuildRepository = require("../../database/repositories/GuildRepository");
const AutomodRepository = require("../../database/repositories/AutomodRepository");
const WelcomeRepository = require("../../database/repositories/WelcomeRepository");
const TicketRepository = require("../../database/repositories/TicketRepository");
const TicketManager = require("../../managers/TicketManager");
const TicketPanelManager = require("../../managers/TicketPanelManager");
const FormRepository = require("../../database/repositories/FormRepository");
const FormManager = require("../../managers/FormManager");
const MessageTriggerRepository = require("../../database/repositories/MessageTriggerRepository");
const MessageTriggerManager = require("../../managers/MessageTriggerManager");
const AutoroleRepository = require("../../database/repositories/AutoroleRepository");
const ui = require("../../utils/ui");
const { CATEGORIES } = require("../../managers/LogCategories");
const WelcomeCardManager = require("../../managers/WelcomeCardManager");
const { validateHttpUrl } = require("../../utils/safeFetch");
const ServerStatsRepository = require("../../database/repositories/ServerStatsRepository");
const ServerStatsManager = require("../../managers/ServerStatsManager");
const AntiNukeRepository = require("../../database/repositories/AntiNukeRepository");
const TempVoiceRepository = require("../../database/repositories/TempVoiceRepository");
const TempVoiceManager = require("../../managers/TempVoiceManager");
const TempChatRepository = require("../../database/repositories/TempChatRepository");
const TempChatManager = require("../../managers/TempChatManager");
const VoiceRecordingRepository = require("../../database/repositories/VoiceRecordingRepository");
const RecordingApi = require("../../services/RecordingService");
const AutorolePanelManager = require("../../managers/AutorolePanelManager");
const { normalizeReactionEmoji } = require("../../utils/reactionEmoji");
const LockdownManager = require("../../managers/LockdownManager");
const SecurityRepository = require("../../database/repositories/SecurityRepository");
const SecurityManager = require("../../managers/SecurityManager");
const ServerToolsRepository = require("../../database/repositories/ServerToolsRepository");
const VerificationManager = require("../../managers/VerificationManager");
const AccountFilterManager = require("../../managers/AccountFilterManager");
const WeeklyReportManager = require("../../managers/WeeklyReportManager");
const BackupManager = require("../../managers/BackupManager");
const AiConfigHandler = require("./aiHandler");
const GlobalTranslateRepository = require("../../database/repositories/GlobalTranslateRepository");

const globalTranslateDrafts = new Map();
const GLOBAL_TRANSLATE_DRAFT_TTL = 10 * 60 * 1000;

function globalTranslateDraftKey(interaction) {
    return `${interaction.guild.id}:${interaction.user.id}`;
}

function getGlobalTranslateDraft(interaction) {
    const key = globalTranslateDraftKey(interaction);
    const draft = globalTranslateDrafts.get(key);
    if (!draft || Date.now() - draft.updatedAt > GLOBAL_TRANSLATE_DRAFT_TTL) {
        globalTranslateDrafts.delete(key);
        return {};
    }
    return draft;
}

function setGlobalTranslateDraft(interaction, changes) {
    const now = Date.now();
    for (const [key, draft] of globalTranslateDrafts) {
        if (now - draft.updatedAt > GLOBAL_TRANSLATE_DRAFT_TTL) globalTranslateDrafts.delete(key);
    }
    globalTranslateDrafts.set(globalTranslateDraftKey(interaction), {
        ...getGlobalTranslateDraft(interaction),
        ...changes,
        updatedAt: now
    });
}

async function handleGlobalTranslate(interaction) {
    const [, action, parameter] = interaction.customId.split(":");
    const guildId = interaction.guild.id;

    if (action === "add") {
        setGlobalTranslateDraft(interaction, { channelId: null, languages: [] });
        return interaction.update(await ConfigPanelManager.build(interaction, "global_translate_add", {}));
    }

    if (action === "overview") {
        globalTranslateDrafts.delete(globalTranslateDraftKey(interaction));
        return interaction.update(await ConfigPanelManager.build(interaction, "global_translate"));
    }

    if (action === "page") {
        return interaction.update(await ConfigPanelManager.build(interaction, "global_translate", Number(parameter)));
    }

    if (action === "add_channel") {
        const channel = interaction.channels.first();
        if (!channel || channel.guildId !== guildId || channel.type !== ChannelType.GuildText) {
            return ui.fail(interaction, "Selecione um canal de texto deste servidor.", "Canal inválido");
        }
        setGlobalTranslateDraft(interaction, { channelId: channel.id });
        return interaction.update(await ConfigPanelManager.build(
            interaction,
            "global_translate_add",
            getGlobalTranslateDraft(interaction)
        ));
    }

    if (action === "add_languages") {
        setGlobalTranslateDraft(interaction, { languages: interaction.values });
        return interaction.update(await ConfigPanelManager.build(
            interaction,
            "global_translate_add",
            getGlobalTranslateDraft(interaction)
        ));
    }

    if (action === "save") {
        const draft = getGlobalTranslateDraft(interaction);
        if (!draft.channelId || !Array.isArray(draft.languages) || draft.languages.length !== 2) {
            return ui.caution(interaction, "Escolha um canal e exatamente dois idiomas antes de salvar.", "Configuração incompleta");
        }

        try {
            const result = await GlobalTranslateRepository.add({
                guildId,
                channelId: draft.channelId,
                language1: draft.languages[0],
                language2: draft.languages[1]
            });
            if (!result.changes) {
                return ui.caution(interaction, "Esse canal já está configurado. Selecione-o na lista para editar.", "Canal já configurado");
            }
        } catch (error) {
            return ui.fail(interaction, error.message, "Idiomas inválidos");
        }

        globalTranslateDrafts.delete(globalTranslateDraftKey(interaction));
        return interaction.update(await ConfigPanelManager.build(interaction, "global_translate"));
    }

    if (action === "edit") {
        return interaction.update(await ConfigPanelManager.build(
            interaction,
            "global_translate_edit",
            interaction.values[0]
        ));
    }

    if (action === "languages") {
        const channelId = parameter;
        if (interaction.values.length !== 2) {
            return ui.caution(interaction, "Selecione exatamente dois idiomas.", "Idiomas inválidos");
        }
        try {
            await GlobalTranslateRepository.setLanguages(
                guildId,
                channelId,
                interaction.values[0],
                interaction.values[1]
            );
        } catch (error) {
            return ui.fail(interaction, error.message, "Idiomas inválidos");
        }
        return interaction.update(await ConfigPanelManager.build(interaction, "global_translate_edit", channelId));
    }

    if (action === "toggle" || action === "remove") {
        const channelId = parameter;
        if (action === "remove") {
            await GlobalTranslateRepository.remove(guildId, channelId);
            return interaction.update(await ConfigPanelManager.build(interaction, "global_translate"));
        }

        const config = await GlobalTranslateRepository.get(guildId, channelId);
        if (!config) return interaction.update(await ConfigPanelManager.build(interaction, "global_translate"));
        await GlobalTranslateRepository.setEnabled(guildId, channelId, !config.enabled);
        return interaction.update(await ConfigPanelManager.build(interaction, "global_translate_edit", channelId));
    }
}

function denied(interaction) {
    return ui.caution(interaction, "Você precisa da permissão **Gerenciar Servidor** para usar este painel.", "Sem permissão");
}

async function replyWithForms(interaction, formId = null, page = 0) {
    const payload = await ConfigPanelManager.build(interaction, "forms", { formId, page });
    return interaction.reply({
        ...payload,
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    });
}

function formPublishProblem(guild, form) {
    const channel = guild.channels.cache.get(form.published_channel_id);
    const reviewChannel = guild.channels.cache.get(form.review_channel_id);
    const validTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
    if (!validTypes.includes(channel?.type)) return "Escolha um canal público válido na configuração do formulário.";
    if (!validTypes.includes(reviewChannel?.type)) return "Escolha um canal privado de revisão válido.";
    const botMember = guild.members.me;
    if (!botMember) return "Não consegui localizar a Nina no servidor para verificar as permissões.";
    for (const [target, isReview] of [[channel, false], [reviewChannel, true]]) {
        const permissions = target.permissionsFor(botMember);
        if (!permissions?.has(PermissionFlagsBits.ViewChannel) ||
            !permissions.has(PermissionFlagsBits.SendMessages) ||
            !permissions.has(PermissionFlagsBits.EmbedLinks) ||
            (isReview && !permissions.has(PermissionFlagsBits.ReadMessageHistory))) {
            const required = isReview
                ? "Ver Canal, Enviar Mensagens, Inserir Links e Ler Histórico de Mensagens"
                : "Ver Canal, Enviar Mensagens e Inserir Links";
            return `A Nina precisa de ${required} em ${target}.`;
        }
    }
    const role = form.review_role_id ? guild.roles.cache.get(form.review_role_id) : null;
    if (form.review_role_id && !role) return "O cargo de revisão escolhido não existe mais.";
    if (role && !role.mentionable &&
        !reviewChannel.permissionsFor(botMember)?.has(PermissionFlagsBits.MentionEveryone)) {
        return `Torne o cargo ${role.name} mencionável ou permita que a Nina mencione cargos no canal de revisão.`;
    }
    return null;
}


/*
=========================
    FERRAMENTAS DO SERVIDOR
    (verificação, contas novas, relatório semanal, backup)
=========================
*/

const textChannelOk = channel => !!channel?.isTextBased?.() && !channel.isThread?.();

function channelProblem(guild, channel) {
    if (!textChannelOk(channel)) return "Selecione um canal de texto válido, não uma thread.";
    const perms = channel.permissionsFor(guild.members.me);
    if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.SendMessages) || !perms.has(PermissionFlagsBits.EmbedLinks)) {
        return `Em ${channel} eu preciso de: ver o canal, enviar mensagens e incorporar links.`;
    }
    return null;
}

function accountActionProblem(guild, action) {
    const me = guild.members.me;
    if (action === "timeout" && !me?.permissions.has(PermissionFlagsBits.ModerateMembers)) {
        return "Para aplicar castigo eu preciso da permissão **Castigar Membros**.";
    }
    if (action === "kick" && !me?.permissions.has(PermissionFlagsBits.KickMembers)) {
        return "Para expulsar eu preciso da permissão **Expulsar Membros**.";
    }
    return null;
}

/** Envia (ou reenvia) o painel de verificação e ativa o sistema, como o /verificacao setup. */
async function publishVerificationPanel(guild, channel) {
    const table = VerificationManager.TABLE;
    const config = await ServerToolsRepository.getConfig(table, guild.id);
    if (!config.role_id) return { error: "Escolha primeiro o cargo verificado." };
    const roleProblem = VerificationManager.checkRoleUsable(guild, guild.roles.cache.get(config.role_id));
    if (roleProblem) return { error: roleProblem };
    const problem = channelProblem(guild, channel);
    if (problem) return { error: problem };
    await ServerToolsRepository.setConfig(table, guild.id, { enabled: 1 });
    const fresh = await ServerToolsRepository.getConfig(table, guild.id);
    await VerificationManager.sendPanel(guild, fresh, channel);
    return { ok: true };
}

/**
 * Aviso depois de deferUpdate + editReply do painel: ui.ok/ui.fail usariam editReply
 * e sobrescreveriam o painel (Components V2 não aceita embeds), então vai como followUp efêmero.
 */
function notify(interaction, kind, description, title) {
    const builder = { ok: ui.success, fail: ui.error, caution: ui.warn }[kind];
    return interaction.followUp({ embeds: [builder(description, title, interaction)], flags: MessageFlags.Ephemeral });
}

function ticketContainerProblem(guild, config) {
    const me = guild.members.me;
    if (TicketManager.normalizeMode(config.mode) === "thread") {
        const parent = config.parent_channel_id && guild.channels.cache.get(config.parent_channel_id);
        if (!parent || parent.type !== ChannelType.GuildText) return "Escolha um canal de texto válido para criar os tópicos.";
        const perms = parent.permissionsFor(me);
        if (!perms?.has(PermissionFlagsBits.ViewChannel) ||
            !perms.has(PermissionFlagsBits.CreatePrivateThreads) ||
            !perms.has(PermissionFlagsBits.SendMessagesInThreads)) {
            return `Em ${parent} preciso de **Ver canal**, **Criar tópicos privados** e **Enviar mensagens em tópicos**.`;
        }
        return null;
    }

    const category = TicketManager.resolveCategory(guild, config);
    if (!category) return "Escolha uma categoria válida para criar os canais de ticket.";
    const perms = category.permissionsFor(me);
    if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.ManageChannels)) {
        return `Na categoria **${category.name}** preciso de **Ver canal** e **Gerenciar canais**.`;
    }
    return null;
}

function ticketPanelProblem(guild, channel, config) {
    if (!channel?.isTextBased?.() || channel.isThread?.()) return "Escolha um canal de texto válido para publicar o painel.";
    const perms = channel.permissionsFor(guild.members.me);
    if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.SendMessages)) {
        return `Em ${channel} preciso de **Ver canal** e **Enviar mensagens**.`;
    }
    if (TicketPanelManager.normalizeFormat(config.panel_format) === "embed" && !perms.has(PermissionFlagsBits.EmbedLinks)) {
        return `Em ${channel} também preciso de **Incorporar links** para publicar o painel embed.`;
    }
    return null;
}

async function publishTicketPanel(guild, config, channel) {
    if (!TicketRepository.isConfigured({ ...config, enabled: 1 })) {
        return { error: "Configure primeiro o canal ou categoria onde os tickets serão criados." };
    }
    const problem = ticketPanelProblem(guild, channel, config);
    if (problem) return { error: problem };

    let options = TicketPanelManager.DEFAULT_OPTIONS;
    if (TicketPanelManager.normalizeTrigger(config.panel_trigger) === "menu") {
        try {
            options = TicketPanelManager.getOptions(config);
        } catch (error) {
            return { error: error.message };
        }
    }

    await channel.send(TicketPanelManager.buildPanel({
        title: config.panel_title || TicketPanelManager.DEFAULT_TITLE,
        description: config.panel_description || TicketPanelManager.DEFAULT_DESCRIPTION,
        format: config.panel_format,
        trigger: config.panel_trigger,
        options,
        thumbnail: guild.iconURL({ size: 256 })
    }));
    return { ok: true };
}

async function ferramentas(interaction) {
    const id = interaction.customId;
    const guild = interaction.guild;
    const guildId = guild.id;
    const Repo = ServerToolsRepository;

    /* ---------- Verificação de entrada ---------- */

    if (id === "config_verif:enabled") {
        const table = VerificationManager.TABLE;
        const c = await Repo.getConfig(table, guildId);
        if (!c.enabled) {
            if (!c.role_id) return ui.caution(interaction, "Escolha primeiro o cargo verificado.", "Cargo não configurado");
            const problem = VerificationManager.checkRoleUsable(guild, guild.roles.cache.get(c.role_id));
            if (problem) return ui.fail(interaction, problem, "Cargo inválido");
        }
        await Repo.setConfig(table, guildId, { enabled: c.enabled ? 0 : 1 });
        return interaction.update(await ConfigPanelManager.build(interaction, "verification"));
    }

    if (id === "config_verif_mode") {
        const mode = interaction.values[0] === "captcha" ? "captcha" : "button";
        await Repo.setConfig(VerificationManager.TABLE, guildId, { mode });
        return interaction.update(await ConfigPanelManager.build(interaction, "verification"));
    }

    if (id === "config_role:verif_role" || id === "config_role:verif_unverified") {
        const isMain = id === "config_role:verif_role";
        const picked = interaction.roles.first();
        const role = picked ? guild.roles.cache.get(picked.id) : null;
        const c = await Repo.getConfig(VerificationManager.TABLE, guildId);
        if (role) {
            const problem = VerificationManager.checkRoleUsable(guild, role);
            if (problem) return ui.fail(interaction, problem, "Cargo inválido");
            if (role.id === (isMain ? c.unverified_role_id : c.role_id)) {
                return ui.fail(interaction, "Os dois cargos precisam ser diferentes.", "Cargos iguais");
            }
        } else if (isMain) {
            return interaction.update(await ConfigPanelManager.build(interaction, "verification"));
        }
        await Repo.setConfig(VerificationManager.TABLE, guildId, isMain ? { role_id: role.id } : { unverified_role_id: role?.id ?? null });
        return interaction.update(await ConfigPanelManager.build(interaction, "verification"));
    }

    if (id === "config_channel:verif_channel") {
        const channel = interaction.channels.first();
        if (!channel) return ui.fail(interaction, "Não consegui identificar o canal selecionado.", "Canal inválido");
        const c = await Repo.getConfig(VerificationManager.TABLE, guildId);
        if (!c.role_id) {
            // Ainda sem cargo: só guarda o canal; o painel é enviado depois.
            const problem = channelProblem(guild, channel);
            if (problem) return ui.fail(interaction, problem, "Canal inválido");
            await Repo.setConfig(VerificationManager.TABLE, guildId, { channel_id: channel.id });
            return interaction.update(await ConfigPanelManager.build(interaction, "verification"));
        }
        await interaction.deferUpdate();
        const result = await publishVerificationPanel(guild, channel).catch(error => ({ error: error.message }));
        await interaction.editReply(await ConfigPanelManager.build(interaction, "verification"));
        return result.ok
            ? notify(interaction, "ok", `Painel enviado em ${channel}. A verificação está ativa.`, "Painel enviado")
            : notify(interaction, "caution", result.error, "Não foi possível enviar o painel");
    }

    if (id === "config_verif:send") {
        const c = await Repo.getConfig(VerificationManager.TABLE, guildId);
        const channel = (c.channel_id && guild.channels.cache.get(c.channel_id)) || interaction.channel;
        await interaction.deferUpdate();
        const result = await publishVerificationPanel(guild, channel).catch(error => ({ error: error.message }));
        await interaction.editReply(await ConfigPanelManager.build(interaction, "verification"));
        return result.ok
            ? notify(interaction, "ok", `Painel enviado em ${channel}. A verificação está ativa.`, "Painel enviado")
            : notify(interaction, "caution", result.error, "Não foi possível enviar o painel");
    }

    /* ---------- Filtro de contas novas ---------- */

    if (id === "config_account:enabled") {
        const table = AccountFilterManager.TABLE;
        const c = await Repo.getConfig(table, guildId);
        if (!c.enabled) {
            const problem = accountActionProblem(guild, c.action);
            if (problem) return ui.fail(interaction, problem, "Faltam permissões");
        }
        await Repo.setConfig(table, guildId, { enabled: c.enabled ? 0 : 1 });
        return interaction.update(await ConfigPanelManager.build(interaction, "accountfilter"));
    }

    if (id === "config_account_action") {
        const action = interaction.values[0];
        if (!Object.keys(AccountFilterManager.ACTIONS).includes(action)) return;
        const problem = accountActionProblem(guild, action);
        if (problem) return ui.fail(interaction, problem, "Faltam permissões");
        await Repo.setConfig(AccountFilterManager.TABLE, guildId, { action });
        return interaction.update(await ConfigPanelManager.build(interaction, "accountfilter"));
    }

    if (id === "config_channel:account_alert") {
        const channel = interaction.channels.first();
        if (!channel) return ui.fail(interaction, "Não consegui identificar o canal selecionado.", "Canal inválido");
        const problem = channelProblem(guild, channel);
        if (problem) return ui.fail(interaction, problem, "Canal inválido");
        await Repo.setConfig(AccountFilterManager.TABLE, guildId, { alert_channel_id: channel.id });
        return interaction.update(await ConfigPanelManager.build(interaction, "accountfilter"));
    }

    /* ---------- Relatório semanal ---------- */

    if (id === "config_report:enabled") {
        const table = WeeklyReportManager.TABLE;
        const c = await Repo.getConfig(table, guildId);
        if (!c.enabled && !c.channel_id) return ui.caution(interaction, "Escolha primeiro o canal da equipe.", "Canal não configurado");
        await Repo.setConfig(table, guildId, { enabled: c.enabled ? 0 : 1 });
        return interaction.update(await ConfigPanelManager.build(interaction, "weeklyreport"));
    }

    if (id === "config_channel:report_channel") {
        const channel = interaction.channels.first();
        if (!channel) return ui.fail(interaction, "Não consegui identificar o canal selecionado.", "Canal inválido");
        const problem = channelProblem(guild, channel);
        if (problem) return ui.fail(interaction, problem, "Canal inválido");
        await Repo.setConfig(WeeklyReportManager.TABLE, guildId, { channel_id: channel.id });
        return interaction.update(await ConfigPanelManager.build(interaction, "weeklyreport"));
    }

    if (id === "config_report_day") {
        const day = Number(interaction.values[0]);
        if (!Number.isInteger(day) || day < 0 || day > 6) return;
        await Repo.setConfig(WeeklyReportManager.TABLE, guildId, { day });
        return interaction.update(await ConfigPanelManager.build(interaction, "weeklyreport"));
    }

    if (id === "config_report:send") {
        const c = await Repo.getConfig(WeeklyReportManager.TABLE, guildId);
        if (!c.channel_id) return ui.caution(interaction, "Escolha primeiro o canal da equipe.", "Canal não configurado");
        await interaction.deferUpdate();
        try {
            await WeeklyReportManager.sendReport(guild, c.channel_id);
        } catch {
            return notify(interaction, "fail", "Não consegui enviar. Verifique se o canal ainda existe e se tenho permissão.", "Falha ao enviar");
        }
        return notify(interaction, "ok", `Relatório enviado em <#${c.channel_id}>.`, "Relatório enviado");
    }

    /* ---------- Backup (somente Administrador, como o /backup) ---------- */

    if (id === "config_backup:create" || id === "config_backup_pick") {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return ui.caution(interaction, "Só quem tem **Administrador** pode usar os backups.", "Sem permissão");
        }

        if (id === "config_backup:create") {
            await interaction.deferUpdate();
            const created = await BackupManager.createBackup(guild, interaction.user.id, null);
            if (created.tooLarge) return notify(interaction, "fail", "A estrutura é grande demais para um backup.", "Backup não criado");
            if (created.limitReached) return notify(interaction, "fail", `Seu plano comporta até ${Number.isFinite(created.max) ? created.max : "∞"} backups (${created.current} em uso). Exclua um backup ou faça upgrade (\`/plano comparar\`).`, "Limite do plano atingido");
            await interaction.editReply(await ConfigPanelManager.build(interaction, "backup"));
            const sum = created.summary;
            return notify(interaction, "ok", `**${created.name}** (ID \`${created.id}\`)\n${sum.roles} cargos · ${sum.categories} categorias · ${sum.channels} canais.`, "Backup criado");
        }

        const backupId = Number(interaction.values[0]);
        const backup = Number.isInteger(backupId) ? await Repo.getBackup(guildId, backupId) : null;
        if (!backup) return ui.caution(interaction, "Não encontrei esse backup neste servidor.", "Backup inexistente");

        const me = guild.members.me;
        const canRestore = me.permissions.has(PermissionFlagsBits.ManageChannels) && me.permissions.has(PermissionFlagsBits.ManageRoles) && !BackupManager.isRestoring(guildId);
        const sum = BackupManager.summarize(backup.data);
        const embed = new EmbedBuilder()
            .setColor(0xfaa61a)
            .setTitle(`${E("pasta")} ${backup.name}`)
            .setDescription(
                `ID \`${backupId}\` · ${sum.roles} cargos · ${sum.categories} categorias · ${sum.channels} canais.\n\n` +
                "**Restaurar** só recria cargos, categorias e canais que **não existem** (comparando pelo nome). Nada é apagado nem alterado, e as permissões que eu não tenho são ignoradas.\n" +
                "**Excluir** remove este backup para sempre." +
                (canRestore ? "" : "\n\n⚠️ Para restaurar eu preciso de **Gerenciar Canais** e **Gerenciar Cargos**, e não pode haver outra restauração em andamento.")
            );
        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`backup:confirm:${backupId}:${interaction.user.id}`).setLabel("Restaurar").setStyle(ButtonStyle.Success).setDisabled(!canRestore),
            new ButtonBuilder().setCustomId(`backup:delete:${backupId}:${interaction.user.id}`).setLabel("Excluir").setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId(`backup:cancel:${interaction.user.id}`).setLabel("Cancelar").setStyle(ButtonStyle.Secondary)
        );
        return interaction.reply({ embeds: [embed], components: [row], flags: MessageFlags.Ephemeral });
    }

    return false;
}

/**
 * Responde imediatamente à interação e só depois reconstrói o painel.
 * Isso evita "Esta interação falhou" quando SQLite/Discord demora mais de 3s.
 */
async function updateTempVoicePanel(interaction, page = "tempvoice") {
    await interaction.deferUpdate();
    return interaction.editReply(await ConfigPanelManager.build(interaction, page));
}

async function execute(interaction) {
    if (!ConfigPanelManager.permissionOk(interaction)) return denied(interaction);

    const id = interaction.customId;

    // IA (servidor e tickets): lógica própria em aiHandler.js
    if (id.startsWith("config_ai")) return AiConfigHandler.execute(interaction);

    if (id === "config_home" || id === "config_refresh") {
        return interaction.update(await ConfigPanelManager.buildHome(interaction));
    }

    if (id === "config_close") {
        await interaction.deferUpdate();
        try {
            await interaction.deleteReply();
        } catch {
            try { await interaction.message?.delete(); } catch { }
        }
        return;
    }

    if (id === "config_security:rules") {
        return interaction.update(await ConfigPanelManager.build(interaction, "security_rules"));
    }

    if (id === "config_security:honeypot") {
        return interaction.update(await ConfigPanelManager.build(interaction, "honeypot"));
    }

    if (id === "config_security:notice") {
        await interaction.deferUpdate();
        const result = await SecurityManager.ensureHoneypotNotice(interaction.guild);
        await interaction.editReply(await ConfigPanelManager.build(interaction, "honeypot"));
        return result.ok
            ? ui.ok(interaction, "O aviso do Honeypot foi publicado no canal-isca.", "Aviso enviado")
            : ui.caution(interaction, result.error, "Não foi possível enviar o aviso");
    }

    if (id === "config_honeypot_action") {
        const action = interaction.values[0];
        if (!SecurityRepository.HONEYPOT_ACTIONS.includes(action)) return;
        await interaction.deferUpdate();
        await SecurityRepository.update(interaction.guild.id, { honeypot_action: action });
        const current = await SecurityRepository.get(interaction.guild.id);
        if (current.honeypot_enabled && current.honeypot_channel_id) {
            await SecurityManager.ensureHoneypotNotice(interaction.guild, current).catch(() => {});
        }
        return interaction.editReply(await ConfigPanelManager.build(interaction, "honeypot"));
    }

    if (id === "config_security:back") {
        return interaction.update(await ConfigPanelManager.build(interaction, "security"));
    }

    if (id === "config_tempvoice:permissions_page") {
        return interaction.update(await ConfigPanelManager.build(interaction, "tempvoice_permissions"));
    }

    if (id === "config_tempvoice:permissions_back") {
        return interaction.update(await ConfigPanelManager.build(interaction, "tempvoice"));
    }

    if (id === "config_ticket_mode") {
        const mode = interaction.values[0] === "channel" ? "channel" : "thread";
        await TicketRepository.setConfig(interaction.guild.id, { mode });
        return interaction.update(await ConfigPanelManager.build(interaction, "tickets"));
    }

    if (id === "config_ticket_format") {
        const format = TicketPanelManager.normalizeFormat(interaction.values[0]);
        await TicketRepository.setConfig(interaction.guild.id, { panel_format: format });
        return interaction.update(await ConfigPanelManager.build(interaction, "tickets"));
    }

    if (id === "config_ticket_trigger") {
        const trigger = TicketPanelManager.normalizeTrigger(interaction.values[0]);
        await TicketRepository.setConfig(interaction.guild.id, { panel_trigger: trigger });
        return interaction.update(await ConfigPanelManager.build(interaction, "tickets"));
    }

    if (id.startsWith("config_ticket:")) {
        const action = id.split(":")[1];
        const config = await TicketRepository.getConfig(interaction.guild.id);

        if (action === "edit_panel") {
            const modal = new ModalBuilder()
                .setCustomId("config_submit:ticket_panel")
                .setTitle("Configurar painel de tickets");
            modal.addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId("titulo")
                        .setLabel("Título")
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(256)
                        .setValue(config.panel_title || TicketPanelManager.DEFAULT_TITLE)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId("descricao")
                        .setLabel("Descrição")
                        .setStyle(TextInputStyle.Paragraph)
                        .setRequired(true)
                        .setMaxLength(2000)
                        .setValue(config.panel_description || TicketPanelManager.DEFAULT_DESCRIPTION)
                )
            );
            return interaction.showModal(modal);
        }

        if (action === "edit_options") {
            let optionsText;
            try {
                optionsText = TicketPanelManager.optionsToText(config);
            } catch {
                optionsText = TicketPanelManager.DEFAULT_OPTIONS
                    .map(option => `${option.label} | ${option.description}`).join("\n");
            }
            const modal = new ModalBuilder()
                .setCustomId("config_submit:ticket_options")
                .setTitle("Opções do menu de tickets");
            modal.addComponents(new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                    .setCustomId("opcoes")
                    .setLabel("Uma opção por linha: rótulo | descrição")
                    .setPlaceholder("Suporte | Atendimento geral; Financeiro | Pagamentos e cobranças")
                    .setStyle(TextInputStyle.Paragraph)
                    .setRequired(true)
                    .setMaxLength(4000)
                    .setValue(optionsText.slice(0, 4000))
            ));
            return interaction.showModal(modal);
        }

        if (action === "publish") {
            const channel = config.panel_channel_id
                ? interaction.guild.channels.cache.get(config.panel_channel_id)
                : null;
            if (!channel) return ui.caution(interaction, "Escolha o canal do painel antes de publicar.", "Canal não configurado");
            await interaction.deferUpdate();
            let result;
            try {
                result = await publishTicketPanel(interaction.guild, config, channel);
            } catch (error) {
                console.error(`[Config:Tickets:${interaction.guild.id}] Falha ao publicar painel:`, error);
                result = { error: "Não consegui publicar o painel. Confira as permissões e tente novamente." };
            }
            await interaction.editReply(await ConfigPanelManager.build(interaction, "tickets"));
            return result.ok
                ? notify(interaction, "ok", `Painel de tickets publicado em ${channel}.`, "Painel publicado")
                : notify(interaction, "caution", result.error, "Painel não publicado");
        }
    }

    if (id === "config_category") {
        const category = interaction.values[0];
        return interaction.update(await ConfigPanelManager.build(interaction, category));
    }

    if (id.startsWith("config_form:")) {
        const [, action, ...params] = id.split(":");
        const guildId = interaction.guild.id;

        if (action === "create") {
            const modal = new ModalBuilder()
                .setCustomId("config_submit:form_create")
                .setTitle("Criar formulário");
            modal.addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder().setCustomId("nome").setLabel("Nome do formulário").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(45)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder().setCustomId("descricao").setLabel("Descrição exibida no painel").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(2000)
                )
            );
            return interaction.showModal(modal);
        }

        if (action === "select") {
            const formId = Number(interaction.values[0]);
            const page = Number(params[0]) || 0;
            return interaction.update(await ConfigPanelManager.build(interaction, "forms", { formId, page }));
        }

        if (action === "page" || action === "list") {
            return interaction.update(await ConfigPanelManager.build(interaction, "forms", {
                page: Number(params[0]) || 0
            }));
        }

        const formId = Number(params[0]);
        const page = Number(params[1]) || 0;
        const form = Number.isSafeInteger(formId) && formId > 0
            ? await FormRepository.getById(guildId, formId)
            : null;
        if (!form) return ui.caution(interaction, "Não encontrei esse formulário neste servidor.", "Formulário não encontrado");

        if (action === "edit") {
            const modal = new ModalBuilder()
                .setCustomId(`config_submit:form_edit:${form.id}:${page}`)
                .setTitle("Editar formulário");
            modal.addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder().setCustomId("nome").setLabel("Nome do formulário").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(45).setValue(form.name)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder().setCustomId("descricao").setLabel("Descrição exibida no painel").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(2000).setValue(String(form.description || "").slice(0, 2000))
                )
            );
            return interaction.showModal(modal);
        }

        if (action === "add_question") {
            const modal = new ModalBuilder()
                .setCustomId(`config_submit:form_question:${form.id}:${page}`)
                .setTitle("Adicionar pergunta");
            modal.addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder().setCustomId("pergunta").setLabel("Texto da pergunta").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(45)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder().setCustomId("tipo").setLabel("Tipo: short/paragraph/single/multiple/yesno").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder().setCustomId("opcoes").setLabel("Opções (separadas por |, para escolhas)").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(1000)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder().setCustomId("obrigatoria").setLabel("Obrigatória? (sim/não; padrão sim)").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(5).setValue("sim")
                )
            );
            return interaction.showModal(modal);
        }

        if (action === "toggle") {
            const enabled = !form.enabled;
            if (enabled) {
                if (!FormManager.getQuestions(form).length) {
                    return ui.caution(interaction, "Adicione pelo menos uma pergunta antes de ativar o formulário.", "Formulário incompleto");
                }
                if (!form.published_channel_id || !form.panel_message_id || !form.review_channel_id) {
                    return ui.caution(interaction, "Publique o painel e configure o canal de revisão antes de ativar o formulário.", "Formulário não publicado");
                }
                const problem = formPublishProblem(interaction.guild, form);
                if (problem) return ui.caution(interaction, problem, "Verifique a configuração");
            }
            await FormRepository.update(guildId, form.id, { enabled: enabled ? 1 : 0 });
            return interaction.update(await ConfigPanelManager.build(interaction, "forms", { formId, page }));
        }

        if (action === "remove_question") {
            const index = Number(interaction.values[0]);
            const questions = FormManager.getQuestions(form);
            if (!Number.isInteger(index) || index < 0 || index >= questions.length) {
                return ui.caution(interaction, "A pergunta selecionada não existe mais.", "Pergunta não encontrada");
            }
            questions.splice(index, 1);
            await FormRepository.update(guildId, form.id, { questions_json: JSON.stringify(questions) });
            return interaction.update(await ConfigPanelManager.build(interaction, "forms", { formId, page }));
        }

        if (action === "delete") {
            return interaction.update(await ConfigPanelManager.build(interaction, "forms", {
                formId,
                page,
                confirmDelete: true
            }));
        }

        if (action === "delete_cancel") {
            return interaction.update(await ConfigPanelManager.build(interaction, "forms", { formId, page }));
        }

        if (action === "delete_confirm") {
            await FormRepository.delete(guildId, form.id);
            return interaction.update(await ConfigPanelManager.build(interaction, "forms", { page }));
        }

        if (action === "publish") {
            const questions = FormManager.getQuestions(form);
            if (!questions.length) {
                return ui.caution(interaction, "Adicione pelo menos uma pergunta antes de publicar.", "Formulário incompleto");
            }
            const problem = formPublishProblem(interaction.guild, form);
            if (problem) return ui.caution(interaction, problem, "Verifique a configuração");

            const channel = interaction.guild.channels.cache.get(form.published_channel_id);
            const reviewChannel = interaction.guild.channels.cache.get(form.review_channel_id);
            const role = form.review_role_id
                ? interaction.guild.roles.cache.get(form.review_role_id)
                : null;
            await interaction.deferUpdate();
            try {
                await FormManager.publishPanel({
                    guildId,
                    form,
                    channel,
                    reviewChannel,
                    reviewRoleId: role?.id
                });
                await interaction.editReply(await ConfigPanelManager.build(interaction, "forms", { formId, page }));
                return interaction.followUp({
                    content: `Painel de **${form.name}** publicado em ${channel}.`,
                    flags: MessageFlags.Ephemeral
                });
            } catch (error) {
                console.error(`[Config:Formularios:${guildId}] Falha ao publicar ${form.id}:`, error);
                await interaction.editReply(await ConfigPanelManager.build(interaction, "forms", { formId, page }));
                return interaction.followUp({
                    content: "Não consegui publicar o formulário. Verifique as permissões nos canais e tente novamente.",
                    flags: MessageFlags.Ephemeral
                });
            }
        }
    }

    if (id.startsWith("config_trigger:")) {
        const [, action, ...params] = id.split(":");
        const guildId = interaction.guild.id;

        if (action === "help") {
            return ui.respond(interaction, ui.info(
                "`/gatilho criar` configura o texto, a frequência, o horário e a ação. Use `/gatilho editar` para alterar esses dados; selecione uma regra aqui para ajustar cargos, canais e pessoas.",
                "Ajuda dos gatilhos",
                interaction
            ), { ephemeral: true });
        }

        if (action === "select") {
            return interaction.update(await ConfigPanelManager.build(interaction, "triggers", {
                triggerId: Number(interaction.values[0]),
                page: Number(params[0]) || 0
            }));
        }

        if (action === "page" || action === "list") {
            return interaction.update(await ConfigPanelManager.build(interaction, "triggers", {
                page: Number(params[0]) || 0
            }));
        }

        const triggerId = Number(params[0]);
        const page = Number(params[1]) || 0;
        const trigger = Number.isSafeInteger(triggerId) && triggerId > 0
            ? await MessageTriggerRepository.getById(guildId, triggerId)
            : null;
        if (!trigger) return ui.caution(interaction, "Não encontrei esse gatilho neste servidor.", "Gatilho não encontrado");

        if (action === "toggle") {
            await MessageTriggerRepository.update(guildId, triggerId, { enabled: trigger.enabled ? 0 : 1 });
            return interaction.update(await ConfigPanelManager.build(interaction, "triggers", { triggerId, page }));
        }
        if (action === "edit") {
            return ui.respond(interaction, ui.info(
                `Edite esta regra com \`/gatilho editar id:${triggerId}\`.`,
                "Editar gatilho",
                interaction
            ), { ephemeral: true });
        }
        if (action === "delete") {
            return interaction.update(await ConfigPanelManager.build(interaction, "triggers", {
                triggerId,
                page,
                confirmDelete: true
            }));
        }
        if (action === "delete_cancel") {
            return interaction.update(await ConfigPanelManager.build(interaction, "triggers", { triggerId, page }));
        }
        if (action === "delete_confirm") {
            await MessageTriggerRepository.delete(guildId, triggerId);
            return interaction.update(await ConfigPanelManager.build(interaction, "triggers", { page }));
        }
    }

    if (id.startsWith("config_global_translate:")) {
        return handleGlobalTranslate(interaction);
    }

    if (id === "config_selfrole_remove") {
        await Promise.all(interaction.values.map(roleId =>
            AutoroleRepository.removeSelfRole(interaction.guild.id, roleId)
        ));
        return interaction.update(await ConfigPanelManager.build(interaction, "autorole"));
    }

    if (id === "config_log_category") {
        const category = interaction.values[0];
        const enabled = !(await GuildRepository.isCategoryEnabled(interaction.guild.id, category));
        await GuildRepository.setCategoryEnabled(interaction.guild.id, category, enabled);
        const label = CATEGORIES[category]?.label || category;
        await interaction.update(await ConfigPanelManager.build(interaction, "logs"));
        return ui.respond(interaction, ui.success(`${label} foi ${enabled ? "ativada" : "desativada"}.`, "Categoria atualizada", interaction), { ephemeral: true });
    }

    if (id === "config_logs:stats") {
        const current = await GuildRepository.isStatsLogsEnabled(interaction.guild.id);
        await GuildRepository.setStatsLogsEnabled(interaction.guild.id, !current);
        return interaction.update(await ConfigPanelManager.build(interaction, "logs"));
    }

    if (id === "config_logs:enabled") {
        const current = await GuildRepository.isLogsEnabled(interaction.guild.id);
        if (!current && !(await GuildRepository.getLogChannel(interaction.guild.id))) {
            return ui.caution(
                interaction,
                "Escolha o canal de logs antes de ativar os registros.",
                "Canal não configurado"
            );
        }

        await GuildRepository.setLogsEnabled(interaction.guild.id, !current);
        return interaction.update(await ConfigPanelManager.build(interaction, "logs"));
    }

    if (id.startsWith("config_toggle:") || id.startsWith("config_lockdown:") || id === "config_autorole:publish") {
        const target = id.split(":")[1];
        const guildId = interaction.guild.id;

        if (target === "topicguard" || target === "security_context" || target === "security_warn" || target === "security_timeout" || target === "security_honeypot" || target === "security_behavior") {
            const current = await SecurityRepository.get(guildId);
            const field = {
                topicguard: "topic_enabled",
                security_context: "contextual_enabled",
                security_warn: "topic_warn_enabled",
                security_timeout: "topic_timeout_enabled",
                security_honeypot: "honeypot_enabled",
                security_behavior: "behavior_enabled"
            }[target];
            if (target === "security_honeypot" && !current.honeypot_enabled && !current.honeypot_channel_id) {
                return ui.caution(interaction, "Escolha primeiro o canal-isca no painel Security Center.", "Canal não configurado");
            }
            if (target === "security_context" && !current.contextual_enabled && !process.env.GROQ_API_KEY) {
                return ui.caution(interaction, "Configure GROQ_API_KEY no ambiente da Nina antes de ativar a análise contextual.", "IA não configurada");
            }
            if (target === "security_honeypot") {
                await interaction.deferUpdate();
                const enabling = !current.honeypot_enabled;
                const updated = await SecurityRepository.update(guildId, { honeypot_enabled: enabling ? 1 : 0 });
                const notice = enabling ? await SecurityManager.ensureHoneypotNotice(interaction.guild, updated) : null;
                await interaction.editReply(await ConfigPanelManager.build(interaction, "honeypot"));
                if (notice && !notice.ok) {
                    return ui.caution(interaction, notice.error, "Honeypot ativado sem aviso");
                }
                return;
            }//
            await SecurityRepository.update(guildId, { [field]: current[field] ? 0 : 1 });
            return interaction.update(await ConfigPanelManager.build(interaction, "security"));
        }

        if (target === "economy") {
            const current = await GuildRepository.isEconomyEnabled(guildId);
            await GuildRepository.setEconomyEnabled(guildId, !current);
            return interaction.update(await ConfigPanelManager.build(interaction, "general"));
        }

        if (id === "config_autorole:publish") {
            await interaction.deferUpdate();
            const selfRoles = await AutoroleRepository.listSelfRoles(interaction.guild.id);
            try {
                await AutorolePanelManager.send(interaction.channel, selfRoles, { source: interaction });
                return interaction.followUp({
                    embeds: [ui.success(`Painel de cargos publicado em ${interaction.channel}.`, "Painel publicado", interaction)],
                    ephemeral: true
                });
            } catch (error) {
                return interaction.followUp({
                    embeds: [ui.error(error.message, "Não foi possível publicar o painel", interaction)],
                    ephemeral: true
                });
            }
        }

        if (id.startsWith("config_lockdown:")) {
            const target = id.split(":")[1];
            const guild = interaction.guild;

            if (target === "enabled") {
                const current = await LockdownManager.getConfig(guild.id);
                if (current.active) {
                    return ui.caution(interaction, "Encerre o lockdown antes de desativar o sistema.", "Lockdown ativo");
                }
                try {
                    await LockdownManager.configure(guild.id, { enabled: !current.enabled });
                } catch (error) {
                    return ui.caution(interaction, error.message, "Configuração alterada");
                }
                return interaction.update(await ConfigPanelManager.build(interaction, "lockdown"));
            }

            if (!["lock", "unlock"].includes(target)) {
                return ui.caution(interaction, "Essa ação de lockdown não existe. Atualize o painel `/config`.", "Ação inválida");
            }

            if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) {
                return ui.caution(interaction, "Você precisa da permissão **Gerenciar Canais** para trancar ou destrancar canais.", "Sem permissão");
            }

            await interaction.deferUpdate();
            try {
                const result = target === "lock"
                    ? await LockdownManager.lock(guild, "Lockdown iniciado pelo painel /config.")
                    : await LockdownManager.restore(guild, "Lockdown encerrado pelo painel /config.");
                const payload = await ConfigPanelManager.build(interaction, "lockdown");
                await interaction.editReply(payload);
                const count = target === "lock" ? result.lockedChannels : result.restoredChannels;
                return interaction.followUp({
                    embeds: [ui.success(`${count} canais foram ${target === "lock" ? "trancados" : "restaurados"}.`, "Lockdown atualizado", interaction)],
                    ephemeral: true
                });
            } catch (error) {
                console.error(`[Config:Lockdown:${guild.id}] Falha ao executar ${target}:`, error);
                // O painel é Components V2: não aceita embeds na mesma mensagem,
                // então o painel é restaurado e o erro vai num aviso separado.
                await interaction.editReply(await ConfigPanelManager.build(interaction, "lockdown"));
                return interaction.followUp({
                    embeds: [ui.error(error.message, "Falha no lockdown", interaction)],
                    flags: MessageFlags.Ephemeral
                });
            }
        }

        if (target === "moderation") {
            const current = await GuildRepository.isModerationEnabled(guildId);
            await GuildRepository.setModerationEnabled(guildId, !current);
            return interaction.update(await ConfigPanelManager.build(interaction, "general"));
        }

        if (target === "levelup") {
            const settings = await GuildRepository.getSettings(guildId);
            await GuildRepository.update(guildId, { levelup_enabled: settings.levelup_enabled ? 0 : 1 });
            return interaction.update(await ConfigPanelManager.build(interaction, "general"));
        }

        if (target === "automod") {
            const current = await AutomodRepository.get(guildId);
            await AutomodRepository.update(guildId, { enabled: current.enabled ? 0 : 1 });
            return interaction.update(await ConfigPanelManager.build(interaction, "automod"));
        }

        if (target === "welcome") {
            const current = await WelcomeRepository.get(guildId);
            await WelcomeRepository.update(guildId, { enabled: current.enabled ? 0 : 1 });
            return interaction.update(await ConfigPanelManager.build(interaction, "welcome"));
        }

        if (target === "tickets") {
            const current = await TicketRepository.getConfig(guildId);
            if (!current.enabled) {
                if (!TicketRepository.isConfigured({ ...current, enabled: 1 })) {
                    return ui.caution(interaction, "Configure primeiro o canal ou categoria onde os tickets serão criados.", "Tickets incompletos");
                }
                const problem = ticketContainerProblem(interaction.guild, current);
                if (problem) return ui.caution(interaction, problem, "Verifique as permissões");
            }
            await TicketRepository.setConfig(guildId, { enabled: current.enabled ? 0 : 1 });
            return interaction.update(await ConfigPanelManager.build(interaction, "tickets"));
        }

        if (target === "stats") {
            const c = await ServerStatsRepository.get(guildId);
            await ServerStatsRepository.setEnabled(guildId, !c.enabled);
            const updated = await ServerStatsRepository.get(guildId);
            if (updated.enabled) await ServerStatsManager.enable(interaction.guild);
            else await ServerStatsManager.disable(interaction.guild, { remove: true });
            return interaction.update(await ConfigPanelManager.build(interaction, "stats"));
        }

        if (target === "antinuke") {
            const c = await AntiNukeRepository.get(guildId);
            await AntiNukeRepository.setEnabled(guildId, !c.enabled);
            return interaction.update(await ConfigPanelManager.build(interaction, "antinuke"));
        }

        const automodFields = new Set(["spam", "emoji", "swear", "mention", "invite", "raid", "image"]);
        if (automodFields.has(target)) {
            const current = await AutomodRepository.get(guildId);
            const field = `${target}_enabled`;
            await AutomodRepository.update(guildId, { [field]: current[field] ? 0 : 1 });
            return interaction.update(await ConfigPanelManager.build(interaction, "automod"));
        }
    }

    if (id === "config_voicerec:enabled") {
        const current = await VoiceRecordingRepository.get(interaction.guild.id);

        if (!current.enabled && !RecordingApi.isConfigured()) {
            return ui.caution(interaction, "A transcrição ainda não foi configurada no host (defina TRANSCRIPTION_GROQ_API_KEY).", "Gravação de calls");
        }

        await VoiceRecordingRepository.update(interaction.guild.id, { enabled: current.enabled ? 0 : 1 });
        return interaction.update(await ConfigPanelManager.build(interaction, "voicerec"));
    }

    if (id === "config_voicerec_max") {
        const minutes = Number(interaction.values[0]);
        if (!VoiceRecordingRepository.MAX_MINUTES_OPTIONS.includes(minutes)) return;
        await VoiceRecordingRepository.update(interaction.guild.id, { max_minutes: minutes });
        return interaction.update(await ConfigPanelManager.build(interaction, "voicerec"));
    }

    if (id === "config_role:voicerec") {
        const roles = [...interaction.roles.values()].filter(role => role.id !== interaction.guild.id);
        await VoiceRecordingRepository.update(interaction.guild.id, { allowed_role_ids: roles.map(role => role.id) });
        return interaction.update(await ConfigPanelManager.build(interaction, "voicerec"));
    }

    if (id.startsWith("config_tempchat:")) {
        const target = id.split(":")[1];
        const guildId = interaction.guild.id;
        const c = await TempChatRepository.get(guildId);

        if (target === "enabled") {
            if (!c.category_id || !c.panel_channel_id) {
                return ui.caution(interaction, "Crie primeiro a estrutura do TempChat.", "TempChat");
            }
            await interaction.deferUpdate();
            await TempChatManager.configure(interaction.guild, { enabled: !c.enabled });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempchat"));
        }
        if (target === "category") {
            const channel = interaction.channels?.get(interaction.values[0])
                ?? interaction.guild.channels.cache.get(interaction.values[0]);
            if (!channel || channel.type !== 4) return ui.fail(interaction, "Selecione uma categoria válida.", "Categoria inválida");
            await interaction.deferUpdate();
            await TempChatManager.configure(interaction.guild, { category_id: channel.id });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempchat"));
        }
        if (target === "panel") {
            const channel = interaction.channels?.get(interaction.values[0])
                ?? interaction.guild.channels.cache.get(interaction.values[0]);
            if (!channel || channel.type !== 0) return ui.fail(interaction, "Selecione um canal de texto válido.", "Canal inválido");
            await interaction.deferUpdate();
            await TempChatManager.configure(interaction.guild, { panel_channel_id: channel.id });
            await TempChatManager.postCreationPanel(channel);
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempchat"));
        }
        if (target === "role") {
            const role = interaction.roles?.first()
                ?? (interaction.values?.[0] ? interaction.guild.roles.cache.get(interaction.values[0]) : null);
            if (!role || role.managed || role.id === interaction.guild.id) return ui.fail(interaction, "Selecione um cargo normal.", "Cargo inválido");
            await interaction.deferUpdate();
            await TempChatManager.configure(interaction.guild, { manager_role_id: role.id, admin_manage: true });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempchat"));
        }
        if (target === "setup") {
            await interaction.deferUpdate();
            const result = await TempChatManager.setup(interaction.guild, { categoryId: c.category_id, panelChannelId: c.panel_channel_id });
            await TempChatManager.configure(interaction.guild, { enabled: true, category_id: result.category.id, panel_channel_id: result.panel.id });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempchat"));
        }
        if (target === "clear") {
            await interaction.deferUpdate();
            await TempChatManager.removeAllRooms(interaction.guild);
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempchat"));
        }
        if (target === "name") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempchat_name").setTitle("Nome dos chats");
            modal.addComponents(new ActionRowBuilder().addComponents(
                new TextInputBuilder().setCustomId("nome").setLabel("Modelo do nome").setPlaceholder("Ex.: 💬 {user}").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(90).setValue(c.name_template)
            ));
            return interaction.showModal(modal);
        }
        if (target === "limits") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempchat_limits").setTitle("Limites do TempChat");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("porusuario").setLabel("Máximo por usuário").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.max_rooms_per_user))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("servidor").setLabel("Máximo de chats no servidor").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.max_rooms_per_guild))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("pessoas").setLabel("Máximo de pessoas por chat").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.max_limit))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("padrao").setLabel("Limite padrão (0 = sem limite)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.default_limit)))
            );
            return interaction.showModal(modal);
        }
        if (target === "duration") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempchat_duration").setTitle("Duração dos chats");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("minimo").setLabel("Tempo mínimo em minutos").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.min_duration))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("maximo").setLabel("Tempo máximo em minutos").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.max_duration))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("padrao").setLabel("Duração padrão").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.default_duration))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("graca").setLabel("Graça para chat vazio (minutos)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.empty_grace_minutes)))
            );
            return interaction.showModal(modal);
        }
        if (target === "blocked") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempchat_blocked").setTitle("Usuários e cargos proibidos");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("usuarios").setLabel("IDs de usuários (separados por vírgula)").setStyle(TextInputStyle.Short).setRequired(false).setValue(c.prohibited_user_ids === "[]" ? "" : c.prohibited_user_ids)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("cargos").setLabel("IDs de cargos (separados por vírgula)").setStyle(TextInputStyle.Short).setRequired(false).setValue(c.prohibited_role_ids === "[]" ? "" : c.prohibited_role_ids))
            );
            return interaction.showModal(modal);
        }
        if (target === "permissions") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempchat_permissions").setTitle("Permissões do dono");
            const labels = [["renomear","Renomear (on/off)",c.owner_rename],["bloquear","Bloquear (on/off)",c.owner_lock],["limite","Alterar limite (on/off)",c.owner_limit],["convidar","Convidar (on/off)",c.owner_invite]];
            modal.addComponents(...labels.map(([id,label,value]) => new ActionRowBuilder().addComponents(
                new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setValue(value ? "on" : "off")
            )));
            return interaction.showModal(modal);
        }
        if (target === "permissions2") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempchat_permissions2").setTitle("Mais permissões do dono");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("transferir").setLabel("Transferir (on/off)").setStyle(TextInputStyle.Short).setRequired(true).setValue(c.owner_transfer ? "on" : "off")),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("excluir").setLabel("Excluir (on/off)").setStyle(TextInputStyle.Short).setRequired(true).setValue(c.owner_delete ? "on" : "off"))
            );
            return interaction.showModal(modal);
        }
    }

    if (id.startsWith("config_tempvoice:")) {
        const target = id.split(":")[1];
        const guildId = interaction.guild.id;
        const c = await TempVoiceRepository.get(guildId);

        if (target === "enabled") {
            if (!c.enabled && !c.trigger_channel_id) {
                return ui.caution(interaction, "Escolha primeiro o canal em que o membro entra para criar a sala.", "TempVoice");
            }
            await interaction.deferUpdate();
            await TempVoiceManager.configure(interaction.guild, { enabled: c.enabled ? false : true });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempvoice"));
        }
        if (target === "autolock") {
            await interaction.deferUpdate();
            await TempVoiceManager.configure(interaction.guild, { auto_lock: !c.auto_lock });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempvoice"));
        }
        if (target === "admin") {
            await interaction.deferUpdate();
            await TempVoiceManager.configure(interaction.guild, { admin_manage: !c.admin_manage });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempvoice_permissions"));
        }
        if (target === "trigger") {
            const channel = interaction.channels.get(interaction.values[0]);
            if (!channel || channel.type !== 2) return ui.fail(interaction, "Selecione um canal de voz válido.", "Canal inválido");
            await interaction.deferUpdate();
            await TempVoiceManager.configure(interaction.guild, { trigger_channel_id: channel.id, enabled: true });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempvoice"));
        }
        if (target === "category") {
            const channel = interaction.channels.get(interaction.values[0]);
            if (!channel || channel.type !== 4) return ui.fail(interaction, "Selecione uma categoria válida.", "Categoria inválida");
            await interaction.deferUpdate();
            await TempVoiceManager.configure(interaction.guild, { category_id: channel.id });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempvoice"));
        }
        if (target === "role") {
            const role = interaction.roles.first();
            if (!role || role.managed || role.id === interaction.guild.id) return ui.fail(interaction, "Selecione um cargo normal e não gerenciado.", "Cargo inválido");
            const me = interaction.guild.members.me;
            if (me?.roles?.highest && role.position >= me.roles.highest.position) return ui.fail(interaction, "A Nina não consegue usar esse cargo por causa da hierarquia.", "Hierarquia inválida");
            await interaction.deferUpdate();
            await TempVoiceManager.configure(interaction.guild, { manager_role_id: role.id });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempvoice_permissions"));
        }
        if (target === "autocreate") {
            await interaction.deferUpdate();
            const result = await TempVoiceManager.setup(interaction.guild, { categoryId: c.category_id, triggerChannelId: c.trigger_channel_id, panelChannelId: c.panel_channel_id });
            await TempVoiceManager.configure(interaction.guild, { enabled: true, category_id: result.category.id, trigger_channel_id: result.trigger.id });
            return interaction.editReply(await ConfigPanelManager.build(interaction, "tempvoice"));
        }
        if (target === "name") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempvoice_name").setTitle("Nome das salas");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("nome").setLabel("Nome da sala").setPlaceholder("Ex.: 🔊 {user} | {username} | Sala de {user}").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(90).setValue(c.name_template))
            );
            return interaction.showModal(modal);
        }
        if (target === "limit") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempvoice_limit").setTitle("Limite padrão");
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("limite").setLabel("Limite de membros (0 a 99)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.default_limit))));
            return interaction.showModal(modal);
        }
        if (target === "permissions") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempvoice_permissions").setTitle("Permissões do dono");
            const labels = [["renomear","Renomear sala (on/off)",c.owner_rename],["bloquear","Bloquear sala (on/off)",c.owner_lock],["limite","Alterar limite (on/off)",c.owner_limit],["expulsar","Expulsar membros (on/off)",c.owner_kick],["transferir","Transferir dono (on/off)",c.owner_transfer]];
            modal.addComponents(...labels.map(([id,label,value]) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setValue(value ? "on" : "off"))));
            return interaction.showModal(modal);
        }
        if (target === "permissions2") {
            const modal = new ModalBuilder().setCustomId("config_submit:tempvoice_permissions2").setTitle("Mais permissões");
            const labels = [["banir","Bloquear membros (on/off)",c.owner_ban],["excluir","Excluir sala (on/off)",c.owner_delete]];
            modal.addComponents(...labels.map(([id,label,value]) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setValue(value ? "on" : "off"))));
            return interaction.showModal(modal);
        }
    }

    if (id.startsWith("config_stats:")) {
        const target = id.split(":")[1];
        const guildId = interaction.guild.id;
        if (target === "enabled") {
            const c = await ServerStatsRepository.get(guildId);
            if (c.enabled) await ServerStatsManager.disable(interaction.guild, { remove: true });
            else await ServerStatsManager.enable(interaction.guild);
            return interaction.update(await ConfigPanelManager.build(interaction, "stats"));
        }
        if (target === "update") {
            await ServerStatsManager.updateGuild(interaction.guild);
            return interaction.update(await ConfigPanelManager.build(interaction, "stats"));
        }
        const c = await ServerStatsRepository.get(guildId);
        const key = `${target}_enabled`;
        if (!(key in c)) return ui.caution(interaction, "Contador inválido.", "Stats");
        await ServerStatsRepository.setCounter(guildId, target, !c[key]);
        if (c.enabled) await ServerStatsManager.updateGuild(interaction.guild);
        return interaction.update(await ConfigPanelManager.build(interaction, "stats"));
    }

    if (id.startsWith("config_antinuke:")) {
        const target = id.split(":")[1];
        if (target === "enabled") {
            const c = await AntiNukeRepository.get(interaction.guild.id);
            await AntiNukeRepository.setEnabled(interaction.guild.id, !c.enabled);
            return interaction.update(await ConfigPanelManager.build(interaction, "antinuke"));
        }
    }

    if (
        id.startsWith("config_verif") || id.startsWith("config_account") || id.startsWith("config_report") ||
        id.startsWith("config_backup") || id === "config_role:verif_role" || id === "config_role:verif_unverified" ||
        id === "config_channel:verif_channel" || id === "config_channel:account_alert" || id === "config_channel:report_channel"
    ) {
        const handled = await ferramentas(interaction);
        if (handled !== false) return handled;
    }

    if (id.startsWith("config_channel:")) {
        const target = id.split(":")[1];
        if (target === "lockdown_channels" || target === "lockdown_categories") {
            const config = await LockdownManager.getConfig(interaction.guild.id);
            if (config.active) return ui.caution(interaction, "Destranque os canais antes de alterar o escopo do lockdown.", "Lockdown ativo");
            const ids = [...interaction.channels.values()].map(channel => channel.id);
            const field = target === "lockdown_channels" ? "channel_ids" : "category_ids";
            await LockdownManager.configure(interaction.guild.id, { [field]: ids });
            return interaction.update(await ConfigPanelManager.build(interaction, "lockdown"));
        }

        if (target === "voicerec_allowed" || target === "voicerec_blocked") {
            const ids = [...interaction.channels.values()].map(channel => channel.id);
            const field = target === "voicerec_allowed" ? "allowed_channel_ids" : "blocked_channel_ids";
            await VoiceRecordingRepository.update(interaction.guild.id, { [field]: ids });
            return interaction.update(await ConfigPanelManager.build(interaction, "voicerec"));
        }

        const channel = interaction.channels.first();
        if (!channel) return ui.fail(interaction, "Não consegui identificar o canal selecionado.", "Canal inválido");

        if (target === "form_public" || target === "form_review") {
            if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
                return ui.fail(interaction, "Selecione um canal de texto ou anúncios válido.", "Canal inválido");
            }
            const [, , formIdValue, pageValue] = id.split(":");
            const formId = Number(formIdValue);
            const form = await FormRepository.getById(interaction.guild.id, formId);
            if (!form) return ui.caution(interaction, "Não encontrei esse formulário neste servidor.", "Formulário não encontrado");
            const field = target === "form_public" ? "published_channel_id" : "review_channel_id";
            await FormRepository.update(interaction.guild.id, formId, { [field]: channel.id });
            return interaction.update(await ConfigPanelManager.build(interaction, "forms", {
                formId,
                page: Number(pageValue) || 0
            }));
        }

        if (target === "trigger_channels") {
            const [, , triggerIdValue, pageValue] = id.split(":");
            const triggerId = Number(triggerIdValue);
            const trigger = await MessageTriggerRepository.getById(interaction.guild.id, triggerId);
            if (!trigger) return ui.caution(interaction, "Não encontrei esse gatilho neste servidor.", "Gatilho não encontrado");
            const channelIds = [...interaction.channels.values()].map(selected => selected.id);
            await MessageTriggerRepository.update(interaction.guild.id, triggerId, {
                channel_ids_json: channelIds
            });
            return interaction.update(await ConfigPanelManager.build(interaction, "triggers", {
                triggerId,
                page: Number(pageValue) || 0
            }));
        }

        if (target === "security_honeypot" || target === "security_alert") {
            if (!channel.isTextBased?.() || channel.isThread?.()) {
                return ui.fail(interaction, "Selecione um canal de texto válido, não uma thread.", "Canal inválido");
            }
            const field = target === "security_honeypot" ? "honeypot_channel_id" : "alert_channel_id";
            const patch = { [field]: channel.id };
            if (target === "security_honeypot") {
                if (channel.id === (await SecurityRepository.get(interaction.guild.id)).alert_channel_id) {
                    return ui.caution(interaction, "O canal-isca não pode ser o mesmo canal de alertas.", "Canal inválido");
                }
                patch.honeypot_enabled = 1;
                patch.honeypot_message_id = null;
                patch.honeypot_notice_channel_id = null;
            }
            await interaction.deferUpdate();
            // Ao trocar o canal-isca, apaga o aviso do canal antigo antes de limpar o ID.
            const previous = await SecurityRepository.get(interaction.guild.id);
            if (target === "security_honeypot" && previous.honeypot_message_id && previous.honeypot_channel_id !== channel.id) {
                const oldChannel = interaction.guild.channels.cache.get(previous.honeypot_notice_channel_id || previous.honeypot_channel_id);
                const oldMessage = await oldChannel?.messages?.fetch?.(previous.honeypot_message_id).catch(() => null);
                await oldMessage?.delete?.().catch(() => {});
            }
            const updated = await SecurityRepository.update(interaction.guild.id, patch);
            let notice = null;
            if (target === "security_honeypot") notice = await SecurityManager.ensureHoneypotNotice(interaction.guild, updated);
            await interaction.editReply(await ConfigPanelManager.build(interaction, "honeypot"));
            if (notice && !notice.ok) {
                return ui.caution(interaction, notice.error, "Canal salvo sem aviso");
            }
            return;
        }

        if (target === "welcome") {
            await WelcomeRepository.update(interaction.guild.id, { channel_id: channel.id });
            return interaction.update(await ConfigPanelManager.build(interaction, "welcome"));
        }

        if (target === "tickets_category") {
            if (channel.type !== ChannelType.GuildCategory) return ui.fail(interaction, "Selecione uma categoria válida.", "Categoria inválida");
            await TicketRepository.setConfig(interaction.guild.id, { category_id: channel.id });
            return interaction.update(await ConfigPanelManager.build(interaction, "tickets"));
        }

        if (target === "tickets") {
            if (channel.type !== ChannelType.GuildText) return ui.fail(interaction, "Selecione um canal de texto válido.", "Canal inválido");
            await TicketRepository.setConfig(interaction.guild.id, { parent_channel_id: channel.id });
            return interaction.update(await ConfigPanelManager.build(interaction, "tickets"));
        }

        if (target === "tickets_panel") {
            if (!channel.isTextBased?.() || channel.isThread?.()) {
                return ui.fail(interaction, "Selecione um canal de texto válido para publicar o painel.", "Canal inválido");
            }
            await TicketRepository.setConfig(interaction.guild.id, { panel_channel_id: channel.id });
            return interaction.update(await ConfigPanelManager.build(interaction, "tickets"));
        }

        if (target === "logs") {
            await GuildRepository.setLogChannel({ guildId: interaction.guild.id, channelId: channel.id });
            await GuildRepository.setLogsEnabled(interaction.guild.id, true);
            return interaction.update(await ConfigPanelManager.build(interaction, "logs"));
        }
    }

    if (id.startsWith("config_user:")) {
        const [, target] = id.split(":");
        if (target === "trigger_users") {
            const [, , triggerIdValue, pageValue] = id.split(":");
            const triggerId = Number(triggerIdValue);
            const trigger = await MessageTriggerRepository.getById(interaction.guild.id, triggerId);
            if (!trigger) return ui.caution(interaction, "Não encontrei esse gatilho neste servidor.", "Gatilho não encontrado");
            const userIds = [...interaction.users.values()].map(user => user.id);
            await MessageTriggerRepository.update(interaction.guild.id, triggerId, {
                user_ids_json: userIds
            });
            return interaction.update(await ConfigPanelManager.build(interaction, "triggers", {
                triggerId,
                page: Number(pageValue) || 0
            }));
        }
    }

    if (id === "config_role:tickets") {
        const role = interaction.roles.first();
        if (role?.id === interaction.guild.id) {
            return ui.caution(interaction, "Não use @everyone como cargo de suporte.", "Cargo inválido");
        }
        await TicketRepository.setConfig(interaction.guild.id, { support_role_id: role?.id ?? null });
        return interaction.update(await ConfigPanelManager.build(interaction, "tickets"));
    }

    if (id.startsWith("config_role:form:")) {
        const role = interaction.roles.first();
        if (role?.id === interaction.guild.id) {
            return ui.caution(interaction, "Não use @everyone como cargo de revisão.", "Cargo inválido");
        }
        const [, , formIdValue, pageValue] = id.split(":");
        const formId = Number(formIdValue);
        const form = await FormRepository.getById(interaction.guild.id, formId);
        if (!form) return ui.caution(interaction, "Não encontrei esse formulário neste servidor.", "Formulário não encontrado");
        await FormRepository.update(interaction.guild.id, formId, { review_role_id: role?.id ?? null });
        return interaction.update(await ConfigPanelManager.build(interaction, "forms", {
            formId,
            page: Number(pageValue) || 0
        }));
    }

    if (id.startsWith("config_role:trigger_roles:")) {
        const [, , triggerIdValue, pageValue] = id.split(":");
        const triggerId = Number(triggerIdValue);
        const trigger = await MessageTriggerRepository.getById(interaction.guild.id, triggerId);
        if (!trigger) return ui.caution(interaction, "Não encontrei esse gatilho neste servidor.", "Gatilho não encontrado");
        const roleIds = [...interaction.roles.values()].map(role => role.id);
        if (roleIds.includes(interaction.guild.id)) {
            return ui.caution(interaction, "@everyone não pode ser usado como filtro de cargo.", "Filtro inválido");
        }
        await MessageTriggerRepository.update(interaction.guild.id, triggerId, {
            role_ids_json: roleIds
        });
        return interaction.update(await ConfigPanelManager.build(interaction, "triggers", {
            triggerId,
            page: Number(pageValue) || 0
        }));
    }

    if (id === "config_role:autorole_join") {
        const role = interaction.roles.first();
        if (!role || role.managed || role.id === interaction.guild.id) return ui.fail(interaction, "Esse cargo não pode ser usado como autorole.", "Cargo inválido");
        const me = interaction.guild.members.me;
        if (me?.roles?.highest && role.position >= me.roles.highest.position) return ui.fail(interaction, "A Nina não consegue atribuir esse cargo porque ele está acima ou no mesmo nível do cargo dela.", "Hierarquia inválida");
        await AutoroleRepository.addJoinRole(interaction.guild.id, role.id);
        return interaction.update(await ConfigPanelManager.build(interaction, "autorole"));
    }

    if (id === "config_role:lockdown_allowed" || id === "config_role:lockdown_denied") {
        const config = await LockdownManager.getConfig(interaction.guild.id);
        if (config.active) return ui.caution(interaction, "Destranque os canais antes de alterar os cargos do lockdown.", "Lockdown ativo");
        const roles = [...interaction.roles.values()];
        if (roles.some(role => role.id === interaction.guild.id)) {
            return ui.caution(interaction, "Selecione cargos específicos; @everyone já é bloqueado automaticamente.", "Cargo inválido");
        }
        const field = id.endsWith("_allowed") ? "allowed_role_ids" : "denied_role_ids";
        const roleIds = roles.map(role => role.id);
        const oppositeField = field === "allowed_role_ids" ? "denied_role_ids" : "allowed_role_ids";
        if (roleIds.some(roleId => config[oppositeField].includes(roleId))) {
            return ui.caution(interaction, "O mesmo cargo não pode aparecer nas listas de acesso permitido e negado.", "Cargos sobrepostos");
        }
        await LockdownManager.configure(interaction.guild.id, { [field]: roleIds });
        return interaction.update(await ConfigPanelManager.build(interaction, "lockdown"));
    }

    if (id === "config_clear:welcome_background") {
        await WelcomeRepository.update(interaction.guild.id, { background_url: null });
        return interaction.update(await ConfigPanelManager.build(interaction, "welcome"));
    }

    if (id === "config_welcome_test") {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        try {
            const config = await WelcomeRepository.get(interaction.guild.id);
            const member = interaction.member;
            const buffer = await WelcomeCardManager.gerarCartao(member, config);
            const anexo = new AttachmentBuilder(buffer, { name: "boas-vindas.png" });
            const conteudo = WelcomeCardManager.aplicarVariaveis(config.message_content, { member });

            return interaction.editReply({
                content: `${E("ui_flask")} **Pré-visualização** (nada foi enviado ao canal de boas-vindas)\n${conteudo}`.slice(0, 2000),
                files: [anexo],
                allowedMentions: { parse: [] }
            });
        } catch (error) {
            console.error("[Config] Falha ao gerar teste de boas-vindas:", error);
            return interaction.editReply({ content: "Não consegui gerar a pré-visualização agora. Tente novamente em instantes." });
        }
    }

    if (id.startsWith("config_modal:") || id.startsWith("config_submit:")) {
        const type = id.split(":")[1];

    if (type === "tempchat_name") {
        const value = interaction.fields.getTextInputValue("nome").trim();
        if (!value) return ui.caution(interaction, "O nome não pode ficar vazio.", "Nome inválido");
        await TempChatManager.configure(interaction.guild, { name_template: value });
        return ui.respond(interaction, ui.success("O modelo de nome dos chats foi atualizado.", "TempChat atualizado", interaction), { ephemeral: true });
    }

    if (type === "tempchat_limits") {
        const perUser = Number.parseInt(interaction.fields.getTextInputValue("porusuario"), 10);
        const server = Number.parseInt(interaction.fields.getTextInputValue("servidor"), 10);
        const maxPeople = Number.parseInt(interaction.fields.getTextInputValue("pessoas"), 10);
        const defaultPeople = Number.parseInt(interaction.fields.getTextInputValue("padrao"), 10);
        if ([perUser, server, maxPeople, defaultPeople].some(value => !Number.isInteger(value) || value < 0)) {
            return ui.caution(interaction, "Todos os limites precisam ser números positivos.", "Valor inválido");
        }
        if (perUser > server || maxPeople > 99 || defaultPeople > maxPeople) {
            return ui.caution(interaction, "Revise os limites: máximo por usuário ≤ máximo do servidor e limite padrão ≤ máximo por chat.", "Valor inválido");
        }
        await TempChatManager.configure(interaction.guild, {
            max_rooms_per_user: perUser,
            max_rooms_per_guild: server,
            max_limit: maxPeople,
            default_limit: defaultPeople
        });
        return ui.respond(interaction, ui.success("Os limites do TempChat foram atualizados.", "TempChat atualizado", interaction), { ephemeral: true });
    }

    if (type === "tempchat_duration") {
        const min = Number.parseInt(interaction.fields.getTextInputValue("minimo"), 10);
        const max = Number.parseInt(interaction.fields.getTextInputValue("maximo"), 10);
        const defaultDuration = Number.parseInt(interaction.fields.getTextInputValue("padrao"), 10);
        const grace = Number.parseInt(interaction.fields.getTextInputValue("graca"), 10);
        if ([min, max, defaultDuration, grace].some(value => !Number.isInteger(value) || value < 0) || min > max || defaultDuration < min || defaultDuration > max) {
            return ui.caution(interaction, "A duração padrão deve ficar entre os limites mínimo e máximo.", "Valor inválido");
        }
        await TempChatManager.configure(interaction.guild, {
            min_duration: min,
            max_duration: max,
            default_duration: defaultDuration,
            empty_grace_minutes: grace
        });
        return ui.respond(interaction, ui.success("Os tempos do TempChat foram atualizados.", "TempChat atualizado", interaction), { ephemeral: true });
    }

    if (type === "tempchat_blocked") {
        const parse = input => input.split(",").map(value => value.trim()).filter(value => /^\d+$/.test(value));
        const users = parse(interaction.fields.getTextInputValue("usuarios"));
        const roles = parse(interaction.fields.getTextInputValue("cargos"));
        await TempChatRepository.set(interaction.guild.id, {
            prohibited_user_ids: JSON.stringify(users),
            prohibited_role_ids: JSON.stringify(roles)
        });
        return ui.respond(interaction, ui.success("Usuários e cargos proibidos foram atualizados.", "TempChat atualizado", interaction), { ephemeral: true });
    }

    if (type === "tempchat_permissions") {
        const read = id => interaction.fields.getTextInputValue(id).trim().toLowerCase() === "on";
        await TempChatManager.configure(interaction.guild, {
            owner_rename: read("renomear"),
            owner_lock: read("bloquear"),
            owner_limit: read("limite"),
            owner_invite: read("convidar")
        });
        return ui.respond(interaction, ui.success("As permissões do dono foram atualizadas.", "TempChat atualizado", interaction), { ephemeral: true });
    }

    if (type === "tempchat_permissions2") {
        await TempChatManager.configure(interaction.guild, {
            owner_transfer: interaction.fields.getTextInputValue("transferir").trim().toLowerCase() === "on",
            owner_delete: interaction.fields.getTextInputValue("excluir").trim().toLowerCase() === "on"
        });
        return ui.respond(interaction, ui.success("As permissões avançadas do dono foram atualizadas.", "TempChat atualizado", interaction), { ephemeral: true });
    }

        if (type === "tempvoice_name") {
        const value = interaction.fields.getTextInputValue("nome").trim();
        if (!value) return ui.caution(interaction, "O nome não pode ficar vazio.", "Nome inválido");
        await TempVoiceManager.configure(interaction.guild, { name_template: value });
        return ui.respond(interaction, ui.success("O formato do nome das novas salas foi atualizado.", "TempVoice atualizado", interaction), { ephemeral: true });
    }

    if (type === "tempvoice_limit") {
        const value = Number.parseInt(interaction.fields.getTextInputValue("limite"), 10);
        if (!Number.isInteger(value) || value < 0 || value > 99) return ui.caution(interaction, "O limite precisa ficar entre 0 e 99.", "Valor inválido");
        await TempVoiceManager.configure(interaction.guild, { default_limit: value });
        return ui.respond(interaction, ui.success("O limite padrão das novas salas foi atualizado.", "TempVoice atualizado", interaction), { ephemeral: true });
    }

    if (type === "tempvoice_permissions") {
        const read = id => interaction.fields.getTextInputValue(id).trim().toLowerCase() === "on";
        await TempVoiceManager.configure(interaction.guild, {
            owner_rename: read("renomear"), owner_lock: read("bloquear"), owner_limit: read("limite"),
            owner_kick: read("expulsar"), owner_transfer: read("transferir")
        });
        return ui.respond(interaction, ui.success("As permissões principais do dono foram atualizadas.", "TempVoice atualizado", interaction), { ephemeral: true });
    }

    if (type === "tempvoice_permissions2") {
        const read = id => interaction.fields.getTextInputValue(id).trim().toLowerCase() === "on";
        await TempVoiceManager.configure(interaction.guild, { owner_ban: read("banir"), owner_delete: read("excluir") });
        return ui.respond(interaction, ui.success("As permissões avançadas do dono foram atualizadas.", "TempVoice atualizado", interaction), { ephemeral: true });
    }

    if (type === "security_timeout") {
        const c = await SecurityRepository.get(interaction.guild.id);
        const modal = new ModalBuilder().setCustomId("config_submit:security_timeout").setTitle("Duração do timeout");
        modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("minutos").setLabel("Duração em minutos (1 a 60)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.topic_timeout_minutes))));
        return interaction.showModal(modal);
    }

    if (type === "security_rule") {
        const modal = new ModalBuilder().setCustomId("config_submit:security_rule").setTitle("Adicionar regra TopicGuard");
        modal.addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("canal").setLabel("ID do canal de texto").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(25)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("assunto").setLabel("Nome do assunto proibido").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(80)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("palavras").setLabel("Palavras/expressões separadas por vírgula").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(900).setPlaceholder("política, eleições, campanha eleitoral"))
        );
        return interaction.showModal(modal);
    }

    if (type === "security_remove_rule") {
        const modal = new ModalBuilder().setCustomId("config_submit:security_remove_rule").setTitle("Remover regra TopicGuard");
        modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("id").setLabel("ID da regra (mostrado no painel)").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(8)));
        return interaction.showModal(modal);
    }

    if (type === "automod_spam") {
            const c = await AutomodRepository.get(interaction.guild.id);
            const modal = new ModalBuilder().setCustomId("config_submit:automod_spam").setTitle("Configurar Spam");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("maximo").setLabel("Máximo de mensagens").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.spam_max_messages))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("intervalo").setLabel("Intervalo em segundos").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.spam_interval_seconds)))
            );
            return interaction.showModal(modal);
        }

        if (type === "automod_raid") {
            const c = await AutomodRepository.get(interaction.guild.id);
            const modal = new ModalBuilder().setCustomId("config_submit:automod_raid").setTitle("Configurar Anti-Raid");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("entradas").setLabel("Entradas para disparar").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.raid_join_threshold))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("intervalo").setLabel("Janela em segundos").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.raid_interval_seconds)))
            );
            return interaction.showModal(modal);
        }

        if (type === "automod_image") {
            const c = await AutomodRepository.get(interaction.guild.id);
            const modal = new ModalBuilder().setCustomId("config_submit:automod_image").setTitle("Configurar Anti-Scam");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("threshold").setLabel("Confiança mínima (0.00 a 1.00)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.image_threshold))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("acao").setLabel("Ação: ignore, delete, warn, kick ou ban").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.image_action)))
            );
            return interaction.showModal(modal);
        }

        if (type === "account_age") {
            const c = await ServerToolsRepository.getConfig(AccountFilterManager.TABLE, interaction.guild.id);
            const modal = new ModalBuilder().setCustomId("config_submit:account_age").setTitle("Idade mínima da conta");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("dias").setLabel("Dias (1 a 90)").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(2).setValue(String(c.min_age_days)))
            );
            return interaction.showModal(modal);
        }

        if (type === "antinuke") {
            const c = await AntiNukeRepository.get(interaction.guild.id);
            const modal = new ModalBuilder().setCustomId("config_submit:antinuke").setTitle("Configurar Anti-Nuke");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("janela").setLabel("Janela (5 a 60 segundos)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.window_seconds))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("canais").setLabel("Limite de canais (2 a 20)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.channel_limit))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("cargos").setLabel("Limite de cargos (2 a 20)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.role_limit))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("membros").setLabel("Limite de bans/kicks (2 a 20)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.member_limit))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("acao").setLabel("Ação: ban ou strip").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(c.action)))
            );
            return interaction.showModal(modal);
        }

        if (type === "welcome_background") {
            const c = await WelcomeRepository.get(interaction.guild.id);
            const modal = new ModalBuilder().setCustomId("config_submit:welcome_background").setTitle("Imagem de fundo");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("url").setLabel("URL da imagem").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(1000).setValue(String(c.background_url || "").slice(0, 1000)).setPlaceholder("https://exemplo.com/imagem.png"))
            );
            return interaction.showModal(modal);
        }

        if (type === "autorole_selfrole") {
            const modal = new ModalBuilder().setCustomId("config_submit:autorole_selfrole").setTitle("Adicionar self-role");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("cargo").setLabel("ID do cargo").setStyle(TextInputStyle.Short).setRequired(true)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("label").setLabel("Texto do botão").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(80)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("emoji").setLabel("Emoji (opcional)").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(100))
            );
            return interaction.showModal(modal);
        }

        if (type === "autorole_reaction") {
            const modal = new ModalBuilder().setCustomId("config_submit:autorole_reaction").setTitle("Cargo por reação");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("canal").setLabel("ID do canal").setStyle(TextInputStyle.Short).setRequired(true)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("mensagem").setLabel("ID da mensagem").setStyle(TextInputStyle.Short).setRequired(true)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("emoji").setLabel("Emoji Unicode ou personalizado").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("cargo").setLabel("ID do cargo").setStyle(TextInputStyle.Short).setRequired(true))
            );
            return interaction.showModal(modal);
        }

        if (type === "autorole_reaction_remove") {
            const modal = new ModalBuilder().setCustomId("config_submit:autorole_reaction_remove").setTitle("Remover cargo por reação");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("id").setLabel("ID da regra (veja no painel)").setStyle(TextInputStyle.Short).setRequired(true))
            );
            return interaction.showModal(modal);
        }

        if (type === "autorole_level") {
            const modal = new ModalBuilder().setCustomId("config_submit:autorole_level").setTitle("Cargo por nível");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("nivel").setLabel("Nível").setStyle(TextInputStyle.Short).setRequired(true)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("cargo").setLabel("ID do cargo").setStyle(TextInputStyle.Short).setRequired(true))
            );
            return interaction.showModal(modal);
        }

        if (type === "welcome_text") {
            const c = await WelcomeRepository.get(interaction.guild.id);
            const modal = new ModalBuilder().setCustomId("config_submit:welcome_text").setTitle("Editar boas-vindas");
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("titulo").setLabel("Título").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(255).setValue(String(c.title_text || "").slice(0, 255))),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("mensagem").setLabel("Mensagem").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(2000).setValue(String(c.message_content || "").slice(0, 2000)))
            );
            return interaction.showModal(modal);
        }

        if (type === "autorole_note") {
            return ui.respond(interaction, ui.info("Para configurações detalhadas de cargos de entrada, self-roles e recompensas por nível, os comandos `/autorole` continuam disponíveis nesta primeira versão do painel.", "Autoroles", interaction), { ephemeral: true });
        }
    }
    // Nenhum handler reconheceu a ação (painel antigo/desatualizado): responde em vez de deixar "interação falhou".
    if (!interaction.replied && !interaction.deferred) {
        return ui.caution(interaction, "Essa opção não está mais disponível. Abra o painel novamente com `/config`.", "Painel desatualizado");
    }
}

async function modal(interaction) {
    if (!ConfigPanelManager.permissionOk(interaction)) return denied(interaction);

    const type = interaction.customId.split(":")[1];
    const guildId = interaction.guild.id;

    if (type.startsWith("ai_")) return AiConfigHandler.modal(interaction);

    if (type === "form_create") {
        let name;
        const description = interaction.fields.getTextInputValue("descricao").trim();
        try {
            name = FormManager.validateFormName(interaction.fields.getTextInputValue("nome"));
        } catch (error) {
            return ui.caution(interaction, error.message, "Nome inválido");
        }
        if (description.length > 2000) return ui.caution(interaction, "A descrição aceita até 2000 caracteres.", "Descrição longa demais");
        if (await FormRepository.getByName(guildId, name)) {
            return ui.caution(interaction, "Já existe um formulário com esse nome.", "Nome duplicado");
        }
        let form;
        try {
            form = await FormRepository.create({
                guildId,
                name,
                description,
                createdBy: interaction.user.id
            });
        } catch (error) {
            if (error?.code === "SQLITE_CONSTRAINT_UNIQUE") {
                return ui.caution(interaction, "Já existe um formulário com esse nome.", "Nome duplicado");
            }
            throw error;
        }
        return replyWithForms(interaction, form.id);
    }

    if (type === "form_edit") {
        const [, , formIdValue, pageValue] = interaction.customId.split(":");
        const formId = Number(formIdValue);
        const page = Number(pageValue) || 0;
        const form = await FormRepository.getById(guildId, formId);
        if (!form) return ui.caution(interaction, "Não encontrei esse formulário neste servidor.", "Formulário não encontrado");

        let name;
        const description = interaction.fields.getTextInputValue("descricao").trim();
        try {
            name = FormManager.validateFormName(interaction.fields.getTextInputValue("nome"));
        } catch (error) {
            return ui.caution(interaction, error.message, "Nome inválido");
        }
        if (description.length > 2000) return ui.caution(interaction, "A descrição aceita até 2000 caracteres.", "Descrição longa demais");
        const duplicate = await FormRepository.getByName(guildId, name);
        if (duplicate && duplicate.id !== formId) {
            return ui.caution(interaction, "Já existe um formulário com esse nome.", "Nome duplicado");
        }
        try {
            await FormRepository.update(guildId, formId, { name, description });
        } catch (error) {
            if (error?.code === "SQLITE_CONSTRAINT_UNIQUE") {
                return ui.caution(interaction, "Já existe um formulário com esse nome.", "Nome duplicado");
            }
            throw error;
        }
        return replyWithForms(interaction, formId, page);
    }

    if (type === "form_question") {
        const [, , formIdValue, pageValue] = interaction.customId.split(":");
        const formId = Number(formIdValue);
        const page = Number(pageValue) || 0;
        const form = await FormRepository.getById(guildId, formId);
        if (!form) return ui.caution(interaction, "Não encontrei esse formulário neste servidor.", "Formulário não encontrado");

        const questions = FormManager.getQuestions(form);
        if (questions.length >= FormManager.MAX_QUESTIONS) {
            return ui.caution(interaction, `O limite é ${FormManager.MAX_QUESTIONS} perguntas por formulário.`, "Limite atingido");
        }
        const typeValue = interaction.fields.getTextInputValue("tipo").trim().toLowerCase();
        const rawRequired = interaction.fields.getTextInputValue("obrigatoria").trim().toLowerCase();
        const requiredValues = {
            sim: true, s: true, yes: true, y: true,
            nao: false, "não": false, n: false, no: false
        };
        if (rawRequired && !Object.hasOwn(requiredValues, rawRequired)) {
            return ui.caution(interaction, "No campo obrigatória, use `sim` ou `não`.", "Valor inválido");
        }
        let question;
        try {
            question = FormManager.normalizeQuestion({
                title: interaction.fields.getTextInputValue("pergunta"),
                type: typeValue,
                choices: ["single", "multiple"].includes(typeValue)
                    ? FormManager.parseChoices(interaction.fields.getTextInputValue("opcoes"))
                    : [],
                required: rawRequired ? requiredValues[rawRequired] : true
            });
        } catch (error) {
            return ui.caution(interaction, error.message, "Pergunta inválida");
        }
        questions.push(question);
        await FormRepository.update(guildId, formId, { questions_json: JSON.stringify(questions) });
        return replyWithForms(interaction, formId, page);
    }

    if (type === "ticket_panel") {
        const title = interaction.fields.getTextInputValue("titulo").trim();
        const description = interaction.fields.getTextInputValue("descricao").trim();
        if (!title || !description) {
            return ui.caution(interaction, "O título e a descrição do painel não podem ficar vazios.", "Texto inválido");
        }
        await TicketRepository.setConfig(guildId, {
            panel_title: title,
            panel_description: description
        });
        return ui.respond(interaction, ui.success("Título e descrição do painel de tickets foram atualizados.", "Painel atualizado", interaction), { ephemeral: true });
    }

    if (type === "ticket_options") {
        let options;
        try {
            options = TicketPanelManager.parseOptions(interaction.fields.getTextInputValue("opcoes"));
        } catch (error) {
            return ui.caution(interaction, error.message, "Opções inválidas");
        }
        await TicketRepository.setConfig(guildId, { panel_options: JSON.stringify(options) });
        return ui.respond(interaction, ui.success(`${options.length} opções foram salvas para o menu de tickets.`, "Opções atualizadas", interaction), { ephemeral: true });
    }

    if (type === "security_timeout") {
        const minutes = Number.parseInt(interaction.fields.getTextInputValue("minutos"), 10);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) return ui.caution(interaction, "A duração precisa ser um número entre 1 e 60 minutos.", "Duração inválida");
        await SecurityRepository.update(guildId, { topic_timeout_minutes: minutes });
        return ui.respond(interaction, ui.success(`Timeout configurado para ${minutes} minuto(s).`, "Security Center atualizado", interaction), { ephemeral: true });
    }

    if (type === "security_rule") {
        const channelId = interaction.fields.getTextInputValue("canal").trim();
        const topic = interaction.fields.getTextInputValue("assunto").trim();
        const rawKeywords = interaction.fields.getTextInputValue("palavras");
        const channel = interaction.guild.channels.cache.get(channelId);
        const keywords = [...new Set(rawKeywords.split(",").map(value => value.trim()).filter(Boolean))].slice(0, 30);
        if (!channel?.isTextBased?.() || channel.isThread?.()) {
            return ui.caution(interaction, "O ID precisa ser de um canal de texto deste servidor, não de uma thread.", "Canal inválido");
        }
        if (!topic || topic.length > 80 || !keywords.length || keywords.some(word => word.length > 80)) {
            return ui.caution(interaction, "Informe um assunto e ao menos uma palavra/expressão válida (até 80 caracteres cada).", "Regra inválida");
        }
        const existing = await SecurityRepository.listRules(guildId);
        if (existing.length >= 50) return ui.caution(interaction, "Este servidor já possui 50 regras TopicGuard. Remova uma antes de adicionar outra.", "Limite atingido");
        const id = await SecurityRepository.addRule({ guildId, channelId, topic, keywords });
        await SecurityRepository.update(guildId, { topic_enabled: 1 });
        return ui.respond(interaction, ui.success(`Regra **#${id} — ${topic}** criada para <#${channelId}>. O TopicGuard foi ativado.`, "Regra adicionada", interaction), { ephemeral: true });
    }

    if (type === "security_remove_rule") {
        const ruleId = Number.parseInt(interaction.fields.getTextInputValue("id"), 10);
        if (!Number.isInteger(ruleId) || ruleId < 1) return ui.caution(interaction, "Informe um ID de regra válido.", "ID inválido");
        const existing = (await SecurityRepository.listRules(guildId)).find(rule => rule.id === ruleId);
        if (!existing) return ui.caution(interaction, "Não encontrei essa regra neste servidor.", "Regra não encontrada");
        await SecurityRepository.removeRule(guildId, ruleId);
        return ui.respond(interaction, ui.success(`A regra **#${ruleId} — ${existing.topic}** foi removida.`, "Regra removida", interaction), { ephemeral: true });
    }

    if (type === "automod_spam") {
        const maximo = Number.parseInt(interaction.fields.getTextInputValue("maximo"), 10);
        const intervalo = Number.parseInt(interaction.fields.getTextInputValue("intervalo"), 10);
        if (!Number.isInteger(maximo) || !Number.isInteger(intervalo) || maximo < 2 || intervalo < 1) return ui.caution(interaction, "Use números válidos (mínimo 2 mensagens e 1 segundo).", "Valores inválidos");
        await AutomodRepository.update(guildId, { spam_max_messages: maximo, spam_interval_seconds: intervalo });
        return ui.respond(interaction, ui.success("Os limites de spam foram atualizados.", "AutoMod atualizado", interaction), { ephemeral: true });
    }

    if (type === "automod_raid") {
        const entradas = Number.parseInt(interaction.fields.getTextInputValue("entradas"), 10);
        const intervalo = Number.parseInt(interaction.fields.getTextInputValue("intervalo"), 10);
        if (!Number.isInteger(entradas) || !Number.isInteger(intervalo) || entradas < 2 || intervalo < 5) return ui.caution(interaction, "Use números válidos (mínimo 2 entradas e janela de 5 segundos).", "Valores inválidos");
        await AutomodRepository.update(guildId, { raid_join_threshold: entradas, raid_interval_seconds: intervalo });
        return ui.respond(interaction, ui.success("Os limites do Anti-Raid foram atualizados.", "Auto-Raid atualizado", interaction), { ephemeral: true });
    }

    if (type === "automod_image") {
        const threshold = Number.parseFloat(interaction.fields.getTextInputValue("threshold").replace(",", "."));
        const action = interaction.fields.getTextInputValue("acao").trim().toLowerCase();
        if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1 || !["ignore", "delete", "warn", "kick", "ban"].includes(action)) return ui.caution(interaction, "Confiança deve ficar entre 0 e 1 e a ação precisa ser ignore, delete, warn, kick ou ban.", "Valores inválidos");
        await AutomodRepository.update(guildId, { image_threshold: threshold, image_action: action });
        return ui.respond(interaction, ui.success("A configuração do Anti-Scam visual foi atualizada.", "Anti-Scam atualizado", interaction), { ephemeral: true });
    }

    if (type === "account_age") {
        const dias = Number.parseInt(interaction.fields.getTextInputValue("dias"), 10);
        if (!Number.isInteger(dias) || dias < 1 || dias > 90) return ui.caution(interaction, "Informe um número de dias entre 1 e 90.", "Valor inválido");
        await ServerToolsRepository.setConfig(AccountFilterManager.TABLE, guildId, { min_age_days: dias });
        return ui.respond(interaction, ui.success(`Contas com menos de **${dias} dia(s)** agora passam pelo filtro.`, "Filtro atualizado", interaction), { ephemeral: true });
    }

    if (type === "antinuke") {
        const janela = Number.parseInt(interaction.fields.getTextInputValue("janela"), 10);
        const canais = Number.parseInt(interaction.fields.getTextInputValue("canais"), 10);
        const cargos = Number.parseInt(interaction.fields.getTextInputValue("cargos"), 10);
        const membros = Number.parseInt(interaction.fields.getTextInputValue("membros"), 10);
        const acao = interaction.fields.getTextInputValue("acao").trim().toLowerCase();
        if (!Number.isInteger(janela) || janela < 5 || janela > 60 || !Number.isInteger(canais) || canais < 2 || canais > 20 || !Number.isInteger(cargos) || cargos < 2 || cargos > 20 || !Number.isInteger(membros) || membros < 2 || membros > 20 || !["ban", "strip"].includes(acao)) {
            return ui.caution(interaction, "Confira os limites e use ação `ban` ou `strip`.", "Valores inválidos");
        }
        await AntiNukeRepository.update(guildId, { window_seconds: janela, channel_limit: canais, role_limit: cargos, member_limit: membros, action: acao });
        return ui.respond(interaction, ui.success("Os limites do Anti-Nuke foram atualizados.", "Anti-Nuke atualizado", interaction), { ephemeral: true });
    }

    if (type === "welcome_background") {
        const url = interaction.fields.getTextInputValue("url").trim();
        try { validateHttpUrl(url); } catch (error) { return ui.caution(interaction, error.message, "URL inválida"); }
        await WelcomeRepository.update(guildId, { background_url: url });
        return ui.respond(interaction, ui.success("A imagem de fundo foi atualizada.", "Boas-vindas atualizadas", interaction), { ephemeral: true });
    }

    if (type === "autorole_selfrole") {
        const roleId = interaction.fields.getTextInputValue("cargo").trim();
        const role = interaction.guild.roles.cache.get(roleId);
        const label = interaction.fields.getTextInputValue("label").trim();
        const emoji = interaction.fields.getTextInputValue("emoji").trim() || null;
        if (!role || role.managed || role.id === interaction.guild.id) return ui.caution(interaction, "ID de cargo inválido ou cargo gerenciado.", "Cargo inválido");
        if (!label) return ui.caution(interaction, "O texto do botão não pode ficar vazio.", "Texto inválido");
        const me = interaction.guild.members.me;
        if (me?.roles?.highest && role.position >= me.roles.highest.position) return ui.caution(interaction, "A Nina não consegue atribuir esse cargo por causa da hierarquia.", "Hierarquia inválida");
        const current = await AutoroleRepository.listSelfRoles(guildId);
        if (current.length >= 25) return ui.caution(interaction, "O painel de self-role aceita no máximo 25 cargos.", "Limite atingido");
        await AutoroleRepository.addSelfRole(guildId, role.id, label, emoji);
        return ui.respond(interaction, ui.success(`${role} foi adicionado aos self-roles.`, "Self-role atualizado", interaction), { ephemeral: true });
    }

    if (type === "autorole_reaction") {
        const channelId = interaction.fields.getTextInputValue("canal").trim();
        const messageId = interaction.fields.getTextInputValue("mensagem").trim();
        const emoji = interaction.fields.getTextInputValue("emoji").trim();
        const roleId = interaction.fields.getTextInputValue("cargo").trim();
        const channel = interaction.guild.channels.cache.get(channelId);
        const role = interaction.guild.roles.cache.get(roleId);

        if (!channel?.isTextBased?.() || channel.isThread?.()) {
            return ui.caution(interaction, "Informe o ID de um canal de texto válido deste servidor.", "Canal inválido");
        }
        if (!/^\d{17,20}$/.test(messageId)) {
            return ui.caution(interaction, "Informe o ID válido da mensagem do Discord.", "Mensagem inválida");
        }
        if (!role || role.managed || role.id === interaction.guild.id) {
            return ui.caution(interaction, "O cargo não existe, é gerenciado ou é @everyone.", "Cargo inválido");
        }
        const botRole = interaction.guild.members.me?.roles?.highest;
        if (!interaction.guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles) ||
            (botRole && role.position >= botRole.position)) {
            return ui.caution(interaction, "A Nina precisa da permissão Gerenciar Cargos e estar acima desse cargo.", "Hierarquia inválida");
        }

        let emojiKey;
        try {
            emojiKey = normalizeReactionEmoji(emoji);
        } catch (error) {
            return ui.caution(interaction, `Não consegui adicionar essa reação: ${error.message}`, "Emoji inválido");
        }

        await interaction.deferReply({ ephemeral: true });
        try {
            const message = await channel.messages.fetch(messageId);
            if (message.guildId !== guildId) {
                return ui.caution(interaction, "A mensagem precisa pertencer a este servidor.", "Mensagem inválida");
            }
            await message.react(emoji);
            await AutoroleRepository.addReactionRole(guildId, channel.id, message.id, role.id, emojiKey);
            return ui.respond(interaction, ui.success(`${emoji} agora atribui/remove ${role} na mensagem ${message.id}.`, "Cargo por reação atualizado", interaction), { ephemeral: true });
        } catch (error) {
            console.error(`[Config:Reação:${guildId}] Falha ao configurar a regra:`, error);
            return ui.fail(interaction, `Não consegui configurar essa reação: ${error.message}`, "Falha ao configurar");
        }
    }

    if (type === "autorole_reaction_remove") {
        const id = Number.parseInt(interaction.fields.getTextInputValue("id"), 10);
        if (!Number.isInteger(id) || id < 1) {
            return ui.caution(interaction, "Informe um ID de regra válido.", "ID inválido");
        }
        const existing = (await AutoroleRepository.listReactionRoles(guildId)).find(rule => rule.id === id);
        if (!existing) return ui.caution(interaction, "Não encontrei essa regra de reação.", "Regra não encontrada");
        await AutoroleRepository.removeReactionRole(guildId, id);
        return ui.respond(interaction, ui.success(`A regra **${id}** foi removida.`, "Regra removida", interaction), { ephemeral: true });
    }

    if (type === "autorole_level") {
        const nivel = Number.parseInt(interaction.fields.getTextInputValue("nivel"), 10);
        const roleId = interaction.fields.getTextInputValue("cargo").trim();
        const role = interaction.guild.roles.cache.get(roleId);
        if (!Number.isInteger(nivel) || nivel < 1 || !role || role.managed || role.id === interaction.guild.id) return ui.caution(interaction, "Informe um nível válido e um ID de cargo válido.", "Valores inválidos");
        const me = interaction.guild.members.me;
        if (me?.roles?.highest && role.position >= me.roles.highest.position) return ui.caution(interaction, "A Nina não consegue atribuir esse cargo por causa da hierarquia.", "Hierarquia inválida");
        await AutoroleRepository.setLevelRole(guildId, nivel, role.id);
        return ui.respond(interaction, ui.success(`${role} agora é recompensa do nível ${nivel}.`, "Level-role atualizado", interaction), { ephemeral: true });
    }

    if (type === "welcome_text") {
        const titulo = interaction.fields.getTextInputValue("titulo").trim();
        const mensagem = interaction.fields.getTextInputValue("mensagem").trim();
        if (!titulo || !mensagem) return ui.caution(interaction, "Título e mensagem não podem ficar vazios.", "Texto inválido");
        if (titulo.length > 255 || mensagem.length > 2000) return ui.caution(interaction, "Título até 255 caracteres e mensagem até 2000.", "Texto longo demais");
        await WelcomeRepository.update(guildId, { title_text: titulo, message_content: mensagem });
        return ui.respond(interaction, ui.success("Os textos de boas-vindas foram atualizados.", "Boas-vindas atualizadas", interaction), { ephemeral: true });
    }
}

module.exports = { execute, modal };
