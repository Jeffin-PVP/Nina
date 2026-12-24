const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
    MessageFlags
} = require("discord.js");

const FormRepository = require("../../database/repositories/FormRepository");
const FormManager = require("../../managers/FormManager");

function requireManager(interaction) {
    return interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
        interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("formulario")
        .setDescription("Cria e publica formulários para o servidor.")
        .addSubcommand(sub => sub
            .setName("criar")
            .setDescription("Cria um formulário.")
            .addStringOption(option => option
                .setName("nome")
                .setDescription("Nome do formulário.")
                .setRequired(true)
                .setMaxLength(45))
            .addStringOption(option => option
                .setName("descricao")
                .setDescription("Texto apresentado no painel.")
                .setRequired(false)
                .setMaxLength(2000)))
        .addSubcommand(sub => sub
            .setName("listar")
            .setDescription("Lista os formulários deste servidor."))
        .addSubcommand(sub => sub
            .setName("publicar")
            .setDescription("Publica o botão para responder ao formulário.")
            .addIntegerOption(option => option
                .setName("id")
                .setDescription("ID mostrado em /formulario listar.")
                .setRequired(true))
            .addChannelOption(option => option
                .setName("canal")
                .setDescription("Canal público onde o formulário será publicado.")
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(true))
            .addChannelOption(option => option
                .setName("canal-revisao")
                .setDescription("Canal privado da equipe que receberá as respostas.")
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(true))
            .addRoleOption(option => option
                .setName("cargo-revisao")
                .setDescription("Cargo autorizado a revisar (opcional).")
                .setRequired(false)))
        .addSubcommand(sub => sub
            .setName("excluir")
            .setDescription("Exclui um formulário e suas respostas.")
            .addIntegerOption(option => option
                .setName("id")
                .setDescription("ID mostrado em /formulario listar.")
                .setRequired(true)))
        .addSubcommand(sub => sub
            .setName("status")
            .setDescription("Ativa ou pausa um formulário publicado.")
            .addIntegerOption(option => option
                .setName("id")
                .setDescription("ID mostrado em /formulario listar.")
                .setRequired(true))
            .addBooleanOption(option => option
                .setName("ativo")
                .setDescription("Se membros podem enviar novas respostas.")
                .setRequired(true)))
        .addSubcommandGroup(group => group
            .setName("pergunta")
            .setDescription("Gerencia as perguntas de um formulário.")
            .addSubcommand(sub => sub
                .setName("adicionar")
                .setDescription("Adiciona uma pergunta.")
                .addIntegerOption(option => option
                    .setName("id-formulario")
                    .setDescription("ID mostrado em /formulario listar.")
                    .setRequired(true))
                .addStringOption(option => option
                    .setName("pergunta")
                    .setDescription("Texto da pergunta (até 45 caracteres).")
                    .setRequired(true)
                    .setMaxLength(45))
                .addStringOption(option => option
                    .setName("tipo")
                    .setDescription("Tipo de resposta.")
                    .addChoices(
                        { name: "Texto curto", value: "short" },
                        { name: "Texto longo", value: "paragraph" },
                        { name: "Escolha única", value: "single" },
                        { name: "Escolha múltipla", value: "multiple" },
                        { name: "Sim ou não", value: "yesno" }
                    )
                    .setRequired(true))
                .addStringOption(option => option
                    .setName("opcoes")
                    .setDescription("Opções para escolha única/múltipla, separadas por |.")
                    .setRequired(false)
                    .setMaxLength(1000))
                .addBooleanOption(option => option
                    .setName("obrigatoria")
                    .setDescription("Se a resposta é obrigatória (padrão: sim).")
                    .setRequired(false)))
            .addSubcommand(sub => sub
                .setName("remover")
                .setDescription("Remove uma pergunta pela posição.")
                .addIntegerOption(option => option
                    .setName("id-formulario")
                    .setDescription("ID mostrado em /formulario listar.")
                    .setRequired(true))
                .addIntegerOption(option => option
                    .setName("posicao")
                    .setDescription("Posição da pergunta mostrada na lista.")
                    .setRequired(true)
                    .setMinValue(1)
                    .setMaxValue(FormManager.MAX_QUESTIONS)))
            .addSubcommand(sub => sub
                .setName("listar")
                .setDescription("Lista as perguntas de um formulário.")
                .addIntegerOption(option => option
                    .setName("id-formulario")
                    .setDescription("ID mostrado em /formulario listar.")
                    .setRequired(true)))),

    async execute(interaction) {
        const guild = interaction.guild;
        if (!guild) {
            return interaction.reply({ content: "Use este comando em um servidor.", flags: MessageFlags.Ephemeral });
        }

        const group = interaction.options.getSubcommandGroup(false);
        const subcommand = interaction.options.getSubcommand();
        if (!requireManager(interaction)) {
            return interaction.reply({
                content: "Você precisa da permissão **Gerenciar Servidor** para configurar formulários.",
                flags: MessageFlags.Ephemeral
            });
        }

        try {
            if (!group && subcommand === "criar") {
                const name = FormManager.validateFormName(interaction.options.getString("nome", true));
                const description = interaction.options.getString("descricao")?.trim() || "";
                if (await FormRepository.getByName(guild.id, name)) {
                    throw new Error("Já existe um formulário com esse nome.");
                }
                const form = await FormRepository.create({
                    guildId: guild.id,
                    name,
                    description,
                    createdBy: interaction.user.id
                });
                return interaction.reply({
                    content: `Formulário **${form.name}** criado com ID **${form.id}**. Adicione perguntas com \`/formulario pergunta adicionar\`.`,
                    flags: MessageFlags.Ephemeral
                });
            }

            if (!group && subcommand === "listar") {
                const forms = await FormRepository.list(guild.id);
                const content = forms.length
                    ? forms.map(form => `**#${form.id} · ${form.name}** — ${FormManager.getQuestions(form).length} pergunta(s) · ${form.enabled ? "publicado" : "rascunho"}`).join("\n")
                    : "Nenhum formulário cadastrado.";
                return interaction.reply({ content, flags: MessageFlags.Ephemeral });
            }

            if (!group && subcommand === "excluir") {
                const id = interaction.options.getInteger("id", true);
                const form = await FormRepository.getById(guild.id, id);
                if (!form) throw new Error("Formulário não encontrado.");
                await FormRepository.delete(guild.id, id);
                return interaction.reply({
                    content: `Formulário **${form.name}** e suas respostas foram excluídos.`,
                    flags: MessageFlags.Ephemeral
                });
            }

            if (!group && subcommand === "status") {
                const id = interaction.options.getInteger("id", true);
                const form = await FormRepository.getById(guild.id, id);
                if (!form) throw new Error("Formulário não encontrado.");
                const enabled = interaction.options.getBoolean("ativo", true);
                await FormRepository.update(guild.id, id, { enabled: enabled ? 1 : 0 });
                return interaction.reply({
                    content: `Formulário **${form.name}** ${enabled ? "ativado" : "pausado"}.`,
                    flags: MessageFlags.Ephemeral
                });
            }

            if (!group && subcommand === "publicar") {
                const id = interaction.options.getInteger("id", true);
                const form = await FormRepository.getById(guild.id, id);
                if (!form) throw new Error("Formulário não encontrado.");
                if (!FormManager.getQuestions(form).length) throw new Error("Adicione pelo menos uma pergunta antes de publicar.");
                const channel = interaction.options.getChannel("canal", true);
                const reviewChannel = interaction.options.getChannel("canal-revisao", true);
                const role = interaction.options.getRole("cargo-revisao");
                const me = guild.members.me;
                for (const target of [channel, reviewChannel]) {
                    const permissions = target.permissionsFor(me);
                    if (!permissions?.has(PermissionFlagsBits.ViewChannel) ||
                        !permissions.has(PermissionFlagsBits.SendMessages) ||
                        !permissions.has(PermissionFlagsBits.EmbedLinks) ||
                        (target === reviewChannel && !permissions.has(PermissionFlagsBits.ReadMessageHistory))) {
                        const required = target === reviewChannel
                            ? "Ver Canal, Enviar Mensagens, Inserir Links e Ler Histórico de Mensagens"
                            : "Ver Canal, Enviar Mensagens e Inserir Links";
                        throw new Error(`Preciso de ${required} em ${target}.`);
                    }
                }
                if (role && !role.mentionable &&
                    !reviewChannel.permissionsFor(me)?.has(PermissionFlagsBits.MentionEveryone)) {
                    throw new Error(`Para mencionar ${role} no canal de revisão, torne o cargo mencionável ou permita mencionar cargos para a Nina.`);
                }
                await FormManager.publishPanel({
                    guildId: guild.id,
                    form,
                    channel,
                    reviewChannel,
                    reviewRoleId: role?.id
                });
                return interaction.reply({
                    content: `✅ **${form.name}** publicado em ${channel}. As respostas serão enviadas para ${reviewChannel}.`,
                    flags: MessageFlags.Ephemeral
                });
            }

            if (group === "pergunta") {
                const formId = interaction.options.getInteger("id-formulario", true);
                const form = await FormRepository.getById(guild.id, formId);
                if (!form) throw new Error("Formulário não encontrado.");
                const questions = FormManager.getQuestions(form);

                if (subcommand === "listar") {
                    const content = questions.length
                        ? questions.map((question, index) =>
                            `**${index + 1}. ${question.title}** · ${FormManager.typeLabel(question.type)} · ${question.required ? "obrigatória" : "opcional"}`
                        ).join("\n")
                        : "Este formulário ainda não tem perguntas.";
                    return interaction.reply({ content, flags: MessageFlags.Ephemeral });
                }

                if (subcommand === "adicionar") {
                    if (questions.length >= FormManager.MAX_QUESTIONS) {
                        throw new Error(`O limite é ${FormManager.MAX_QUESTIONS} perguntas por formulário.`);
                    }
                    const type = interaction.options.getString("tipo", true);
                    const rawChoices = interaction.options.getString("opcoes");
                    if ((type === "single" || type === "multiple") && !rawChoices) {
                        throw new Error("Informe as opções separadas por |.");
                    }
                    const question = FormManager.normalizeQuestion({
                        title: interaction.options.getString("pergunta", true),
                        type,
                        choices: ["single", "multiple"].includes(type)
                            ? FormManager.parseChoices(rawChoices)
                            : [],
                        required: interaction.options.getBoolean("obrigatoria") ?? true
                    });
                    questions.push(question);
                    await FormRepository.update(guild.id, formId, { questions_json: JSON.stringify(questions) });
                    return interaction.reply({
                        content: `Pergunta **${questions.length}** adicionada ao formulário **${form.name}**.`,
                        flags: MessageFlags.Ephemeral
                    });
                }

                if (subcommand === "remover") {
                    const position = interaction.options.getInteger("posicao", true);
                    if (position > questions.length) throw new Error("Não existe uma pergunta nessa posição.");
                    questions.splice(position - 1, 1);
                    await FormRepository.update(guild.id, formId, { questions_json: JSON.stringify(questions) });
                    return interaction.reply({
                        content: `Pergunta **${position}** removida de **${form.name}**.`,
                        flags: MessageFlags.Ephemeral
                    });
                }
            }
        } catch (error) {
            if (error?.code === "SQLITE_CONSTRAINT_UNIQUE") {
                return interaction.reply({ content: "Já existe um formulário com esse nome.", flags: MessageFlags.Ephemeral });
            }
            console.error(`[Formulários:${guild.id}] Falha no comando:`, error);
            return interaction.reply({
                content: error.message || "Não consegui processar o formulário.",
                flags: MessageFlags.Ephemeral
            });
        }
    }
};
