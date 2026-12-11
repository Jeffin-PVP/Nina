const {
    SlashCommandBuilder,
    ApplicationIntegrationType,
    InteractionContextType
} = require("discord.js");

const AIManager = require("../../ai/AIManager");
const AiRepository = require("../../database/repositories/AiRepository");
const PlanManager = require("../../managers/PlanManager");

const ui = require("../../utils/ui");

module.exports = {

    data: new SlashCommandBuilder()
        .setName("ia")
        .setDescription("Use a IA da Nina sem precisar adicionar o bot ao servidor.")
        .setIntegrationTypes(
            ApplicationIntegrationType.GuildInstall,
            ApplicationIntegrationType.UserInstall
        )
        .setContexts(
            InteractionContextType.Guild,
            InteractionContextType.BotDM,
            InteractionContextType.PrivateChannel
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName("perguntar")
                .setDescription("Faça uma pergunta para a IA da Nina.")
                .addStringOption(option =>
                    option
                        .setName("pergunta")
                        .setDescription("O que você quer perguntar para a IA?")
                        .setRequired(true)
                        .setMaxLength(4000)
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName("uso")
                .setDescription("Veja seu limite e uso diário da IA.")
        ),

    async execute(interaction) {

        if (interaction.options.getSubcommand() === "uso") {
            const userId = interaction.user.id;
            const [userLimit, globalUsed] = await Promise.all([
                AiRepository.getUserDailyLimit(userId),
                AiRepository.getGlobalDailyUsage(userId)
            ]);

            let description;
            if (userLimit.configured) {
                description = `**Uso hoje (todos os servidores):** ${globalUsed}\n**Seu limite diário global:** ${userLimit.limit === null ? "Ilimitado" : userLimit.limit}\n\nO uso é reiniciado diariamente.`;
            } else if (interaction.guild) {
                const [guildLimit, guildUsed] = await Promise.all([
                    PlanManager.limit(interaction.guild.id, "ai_user_daily"),
                    AiRepository.getDailyUsage(interaction.guild.id, userId)
                ]);
                description = `**Uso hoje (todos os servidores):** ${globalUsed}\n**Uso neste servidor:** ${guildUsed}\n**Limite padrão neste servidor:** ${Number.isFinite(guildLimit) ? guildLimit : "Ilimitado"} mensagens por dia\n\nO limite padrão é definido pelo plano de cada servidor.`;
            } else {
                description = `**Uso hoje (todos os servidores):** ${globalUsed}\n**Limite pessoal global:** não configurado\n\nSem um limite pessoal, valem os limites definidos pelo plano de cada servidor.`;
            }

            return ui.respond(interaction, ui.info(description, "Seu uso da IA", interaction), { ephemeral: true });
        }

        const question = interaction.options.getString("pergunta", true).trim();

        if (!question) {
            return ui.fail(interaction, "Você precisa escrever uma pergunta.", "Pergunta vazia");
        }

        await interaction.deferReply();

        try {

            const response = await AIManager.askUser({
                interaction,
                question
            });

            if (!response) {
                return ui.respond(interaction, ui.error("A IA não retornou uma resposta. Tente reformular a pergunta.", "Sem resposta", interaction));
            }

            // Descrição de embed aceita até 4096 caracteres; quebramos um pouco antes.
            const chunks = [];

            for (let i = 0; i < response.length; i += 3900) {
                chunks.push(response.slice(i, i + 3900));
            }

            const first = ui.panel({
                color: ui.COLORS.brand,
                emoji: "ai",
                title: "Nina responde",
                description: chunks.shift() || "Sem resposta.",
                fields: [{
                    name: `${ui.mood("pensativa") || ""} Pergunta`.trim(),
                    value: ui.quote(ui.clip(question, 300))
                }],
                source: interaction
            });

            await interaction.editReply({ embeds: [first] });

            for (const chunk of chunks) {
                await interaction.followUp({
                    embeds: [ui.base(ui.COLORS.brand, interaction).setDescription(chunk)]
                });
            }

        } catch (error) {

            console.error("[IA] Erro no /ia perguntar:", error);

            await ui.respond(interaction, ui.error(
                "Não consegui falar com a IA agora. Tente novamente em alguns instantes.",
                "IA indisponível",
                interaction
            ));

        }

    }

};
