const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
    MessageFlags
} = require("discord.js");

const MessageTriggerRepository = require("../../database/repositories/MessageTriggerRepository");
const MessageTriggerManager = require("../../managers/MessageTriggerManager");

const DAY_NAMES = {
    dom: 0, domingo: 0, sun: 0,
    seg: 1, segunda: 1, mon: 1,
    ter: 2, terca: 2, terça: 2, tue: 2,
    qua: 3, quarta: 3, wed: 3,
    qui: 4, quinta: 4, thu: 4,
    sex: 5, sexta: 5, fri: 5,
    sab: 6, sabado: 6, sábado: 6, sat: 6
};
const ACTION_CHOICES = Object.entries(MessageTriggerManager.ACTIONS)
    .map(([value, name]) => ({ name, value }));

function canManage(interaction) {
    return interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
        interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
}

function parseDays(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (!raw || raw === "todos") return [];
    const days = raw.split(/[,\s|]+/).filter(Boolean).map(day => {
        if (/^[0-6]$/.test(day)) return Number(day);
        if (Object.hasOwn(DAY_NAMES, day)) return DAY_NAMES[day];
        throw new Error(`Dia "${day}" inválido. Use dom, seg, ter, qua, qui, sex, sáb ou 0–6.`);
    });
    return [...new Set(days)].sort((a, b) => a - b);
}

function changesForRepository(config) {
    return {
        ...config,
        role_ids_json: config.role_ids,
        channel_ids_json: config.channel_ids,
        user_ids_json: config.user_ids,
        schedule_days_json: config.schedule_days
    };
}

function buildOptions(subcommand, { requiredName = false, requiredAction = false } = {}) {
    if (requiredName) {
        subcommand.addStringOption(option => option.setName("nome").setDescription("Nome do gatilho.").setRequired(true).setMaxLength(80));
    }
    if (requiredAction) {
        subcommand.addStringOption(option => option.setName("acao").setDescription("Ação do gatilho.").setRequired(true).addChoices(...ACTION_CHOICES));
    }
    if (!requiredName) {
        subcommand.addStringOption(option => option.setName("nome").setDescription("Nome do gatilho.").setRequired(false).setMaxLength(80));
    }

    const options = subcommand
        .addStringOption(option => option.setName("correspondencia").setDescription("Como comparar o texto da mensagem.").setRequired(false).addChoices(
            { name: "Qualquer mensagem", value: "any" },
            { name: "Contém texto", value: "contains" },
            { name: "Texto exato", value: "exact" },
            { name: "Começa com", value: "starts_with" },
            { name: "Termina com", value: "ends_with" }
        ))
        .addStringOption(option => option.setName("texto").setDescription("Texto a comparar (não use com “qualquer mensagem”).").setRequired(false).setMaxLength(200))
        .addRoleOption(option => option.setName("cargo").setDescription("Só dispara se o autor tiver este cargo.").setRequired(false))
        .addChannelOption(option => option.setName("canal").setDescription("Canal onde a mensagem deve ocorrer.").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(false))
        .addUserOption(option => option.setName("usuario").setDescription("Limita a mensagem a este usuário.").setRequired(false))
        .addIntegerOption(option => option.setName("quantidade").setDescription("Correspondências do autor necessárias na janela (1–100).").setMinValue(1).setMaxValue(100).setRequired(false))
        .addIntegerOption(option => option.setName("janela_segundos").setDescription("Janela móvel para contar mensagens (1–86400).").setMinValue(1).setMaxValue(86400).setRequired(false))
        .addStringOption(option => option.setName("dias").setDescription("Dias: dom,seg,ter,qua,qui,sex,sab; “todos” remove o filtro.").setRequired(false).setMaxLength(60))
        .addStringOption(option => option.setName("inicio").setDescription("Início do horário local, HH:MM.").setRequired(false).setMaxLength(5))
        .addStringOption(option => option.setName("fim").setDescription("Fim do horário local, HH:MM.").setRequired(false).setMaxLength(5))
        .addStringOption(option => option.setName("fuso").setDescription("Fuso IANA, padrão America/Sao_Paulo.").setRequired(false).setMaxLength(64))
        .addStringOption(option => option.setName("valor_acao").setDescription("Emoji, resposta, minutos do timeout ou ID do cargo de ação.").setRequired(false).setMaxLength(1800))
        .addRoleOption(option => option.setName("cargo_acao").setDescription("Cargo a adicionar/remover nas ações de cargo.").setRequired(false));

    if (!requiredAction) {
        options.addStringOption(option => option.setName("acao").setDescription("Ação do gatilho.").setRequired(false).addChoices(...ACTION_CHOICES));
    }

    return options;
}

function currentAsInput(current) {
    return MessageTriggerManager.normalizeTrigger({
        ...current,
        role_ids: current.role_ids_json,
        channel_ids: current.channel_ids_json,
        user_ids: current.user_ids_json,
        schedule_days: current.schedule_days_json
    });
}

function collectOptions(interaction, base = {}) {
    const options = interaction.options;
    const name = options.getString("nome");
    const selectedMode = options.getString("correspondencia");
    const text = options.getString("texto");
    const mode = selectedMode ?? (text && base.match_mode === "any" ? "contains" : base.match_mode);
    const role = options.getRole("cargo");
    const channel = options.getChannel("canal");
    const user = options.getUser("usuario");
    const days = options.getString("dias");
    const start = options.getString("inicio");
    const end = options.getString("fim");
    const timezone = options.getString("fuso");
    const action = options.getString("acao");
    const actionValue = options.getString("valor_acao");
    const actionRole = options.getRole("cargo_acao");

    return {
        ...base,
        ...(name !== null ? { name } : {}),
        ...(mode !== null ? { match_mode: mode, ...(mode === "any" ? { match_text: "" } : {}) } : {}),
        ...(text !== null ? { match_text: text } : {}),
        ...(role ? { role_ids: [role.id] } : {}),
        ...(channel ? { channel_ids: [channel.id] } : {}),
        ...(user ? { user_ids: [user.id] } : {}),
        ...(options.getInteger("quantidade") !== null ? { count_threshold: options.getInteger("quantidade") } : {}),
        ...(options.getInteger("janela_segundos") !== null ? { window_seconds: options.getInteger("janela_segundos") } : {}),
        ...(days !== null ? { schedule_days: parseDays(days) } : {}),
        ...(start !== null ? { schedule_start: start || null } : {}),
        ...(end !== null ? { schedule_end: end || null } : {}),
        ...(timezone !== null ? { timezone } : {}),
        ...(action !== null ? { action } : {}),
        ...(actionValue !== null ? { action_value: actionValue } : {}),
        ...(actionRole ? { action_value: actionRole.id } : {})
    };
}

function listText(triggers) {
    if (!triggers.length) return "Nenhum gatilho cadastrado.";
    const visible = triggers.slice(0, 20).map(trigger => {
        const mode = MessageTriggerManager.MATCH_MODES[trigger.match_mode] || trigger.match_mode;
        const summary = trigger.match_text ? ` · ${trigger.match_text}` : "";
        const action = MessageTriggerManager.ACTIONS[trigger.action] || trigger.action;
        return `**#${trigger.id} · ${trigger.name}** — ${trigger.enabled ? "Ativo" : "Pausado"}\n${mode}${summary} · ${trigger.count_threshold}× em ${trigger.window_seconds}s · ${action}`;
    });
    if (triggers.length > visible.length) visible.push(`…e mais ${triggers.length - visible.length}. Abra \`/config → Gatilhos\` para navegar.`);
    return visible.join("\n\n").slice(0, 1900);
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("gatilho")
        .setDescription("Cria automações por mensagens, cargos, canais, horários e frequência.")
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand(sub => buildOptions(
            sub.setName("criar").setDescription("Cria um gatilho de mensagem."),
            { requiredName: true, requiredAction: true }
        ))
        .addSubcommand(sub => sub.setName("listar").setDescription("Lista os gatilhos do servidor."))
        .addSubcommand(sub => sub
            .setName("status")
            .setDescription("Ativa ou pausa um gatilho.")
            .addIntegerOption(option => option.setName("id").setDescription("ID mostrado na lista.").setRequired(true).setMinValue(1))
            .addBooleanOption(option => option.setName("ativo").setDescription("Permite que o gatilho dispare.").setRequired(true)))
        .addSubcommand(sub => sub
            .setName("excluir")
            .setDescription("Exclui um gatilho e seu histórico de contagem.")
            .addIntegerOption(option => option.setName("id").setDescription("ID mostrado na lista.").setRequired(true).setMinValue(1))
            .addBooleanOption(option => option.setName("confirmar").setDescription("Confirma a exclusão permanente.").setRequired(true)))
        .addSubcommand(sub => buildOptions(
            sub
                .setName("editar")
                .setDescription("Atualiza os filtros, horário, frequência ou ação.")
                .addIntegerOption(option => option.setName("id").setDescription("ID mostrado na lista.").setRequired(true).setMinValue(1))
        )),

    async execute(interaction) {
        if (!interaction.guild || !canManage(interaction)) {
            return interaction.reply({
                content: "Use este comando em um servidor e tenha a permissão Gerenciar Servidor.",
                flags: MessageFlags.Ephemeral
            });
        }

        const guildId = interaction.guild.id;
        const subcommand = interaction.options.getSubcommand();

        try {
            if (subcommand === "listar") {
                return interaction.reply({ content: listText(await MessageTriggerRepository.list(guildId)), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
            }

            if (subcommand === "criar") {
                if ((await MessageTriggerRepository.list(guildId)).length >= MessageTriggerManager.MAX_RULES_PER_GUILD) {
                    throw new Error(`O limite é ${MessageTriggerManager.MAX_RULES_PER_GUILD} gatilhos por servidor.`);
                }
                const config = MessageTriggerManager.normalizeTrigger(collectOptions(interaction, {
                    count_threshold: 1,
                    window_seconds: 600,
                    timezone: "America/Sao_Paulo",
                    match_mode: "any",
                    match_text: "",
                    role_ids: [],
                    channel_ids: [],
                    user_ids: [],
                    schedule_days: [],
                    schedule_start: null,
                    schedule_end: null
                }));
                if (await MessageTriggerRepository.getByName(guildId, config.name)) {
                    throw new Error("Já existe um gatilho com esse nome.");
                }
                const trigger = await MessageTriggerRepository.create({
                    guild_id: guildId,
                    created_by: interaction.user.id,
                    ...config
                });
                return interaction.reply({
                    content: `Gatilho **#${trigger.id} · ${trigger.name}** criado e ativado. Ajuste filtros de cargos/canais em \`/config → Gatilhos\`.`,
                    flags: MessageFlags.Ephemeral,
                    allowedMentions: { parse: [] }
                });
            }

            if (subcommand === "status") {
                const triggerId = interaction.options.getInteger("id", true);
                const trigger = await MessageTriggerRepository.getById(guildId, triggerId);
                if (!trigger) throw new Error("Gatilho não encontrado.");
                const enabled = interaction.options.getBoolean("ativo", true);
                await MessageTriggerRepository.update(guildId, triggerId, { enabled: enabled ? 1 : 0 });
                return interaction.reply({
                    content: `Gatilho **#${triggerId} · ${trigger.name}** ${enabled ? "ativado" : "pausado"}.`,
                    flags: MessageFlags.Ephemeral
                });
            }

            if (subcommand === "excluir") {
                const triggerId = interaction.options.getInteger("id", true);
                if (!interaction.options.getBoolean("confirmar", true)) {
                    return interaction.reply({ content: "Exclusão cancelada.", flags: MessageFlags.Ephemeral });
                }
                const trigger = await MessageTriggerRepository.getById(guildId, triggerId);
                if (!trigger) throw new Error("Gatilho não encontrado.");
                await MessageTriggerRepository.delete(guildId, triggerId);
                return interaction.reply({
                    content: `Gatilho **#${triggerId} · ${trigger.name}** e o histórico de contagem foram excluídos.`,
                    flags: MessageFlags.Ephemeral
                });
            }

            if (subcommand === "editar") {
                const triggerId = interaction.options.getInteger("id", true);
                const current = await MessageTriggerRepository.getById(guildId, triggerId);
                if (!current) throw new Error("Gatilho não encontrado.");
                const config = MessageTriggerManager.normalizeTrigger(
                    collectOptions(interaction, currentAsInput(current))
                );
                if (await MessageTriggerRepository.getByName(guildId, config.name).then(existing => existing && existing.id !== triggerId)) {
                    throw new Error("Já existe outro gatilho com esse nome.");
                }
                await MessageTriggerRepository.update(guildId, triggerId, changesForRepository(config));
                return interaction.reply({
                    content: `Gatilho **#${triggerId} · ${config.name}** atualizado.`,
                    flags: MessageFlags.Ephemeral,
                    allowedMentions: { parse: [] }
                });
            }
        } catch (error) {
            if (error?.code === "SQLITE_CONSTRAINT_UNIQUE") {
                return interaction.reply({ content: "Já existe um gatilho com esse nome.", flags: MessageFlags.Ephemeral });
            }
            console.error(`[Gatilhos:${guildId}] Falha no comando:`, error);
            return interaction.reply({
                content: error.message || "Não consegui processar o gatilho.",
                flags: MessageFlags.Ephemeral
            });
        }
    }
};
