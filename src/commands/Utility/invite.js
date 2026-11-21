const { SlashCommandBuilder } = require("discord.js");

const { E } = require("../../config/emojiRegistry");
const LINKS = require("../../config/links");
const { createLinkButtons } = require("../../utils/linkButtons");
const ui = require("../../utils/ui");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("invite")
        .setDescription("Mostra como adicionar a Nina a um servidor."),

    async execute(interaction) {
        await interaction.deferReply();

        const clientId =
            process.env.CLIENT_ID ||
            interaction.applicationId ||
            interaction.client.application?.id ||
            interaction.client.user.id;

        const inviteUrl = new URL("https://discord.com/oauth2/authorize");
        inviteUrl.searchParams.set("client_id", clientId);
        inviteUrl.searchParams.set("scope", "bot applications.commands");
        inviteUrl.searchParams.set("permissions", "8");
        inviteUrl.searchParams.set("integration_type", "0");

        const embed = ui.titled(
            ui.COLORS.brand,
            "bot",
            "Convide a Nina",
            `**Leve a Nina para o seu servidor**\n` +
            `Ela reúne diversão, economia, moderação e ferramentas práticas em um só lugar.`,
            interaction
        )
            .setThumbnail(interaction.client.user.displayAvatarURL({ size: 256 }))
            .addFields(
                {
                    name: `${E("sparkle")} O que ela oferece`,
                    value:
                        `${E("moneybag")} Economia e ranking\n` +
                        `${E("escudo")} Moderação e segurança\n` +
                        `${E("ticket")} Tickets e atendimento\n` +
                        `${E("config")} Painel de configuração\n` +
                        `${E("ai")} Recursos de inteligência artificial`,
                    inline: true
                },
                {
                    name: `${E("globo")} Precisa de ajuda?`,
                    value:
                        `Entre no servidor oficial para tirar dúvidas,\n` +
                        `reportar problemas e acompanhar novidades.`,
                    inline: true
                }
            )
            .setFooter({
                text: `Obrigado por escolher a Nina • Solicitação de ${interaction.user.username}`,
                iconURL: interaction.client.user.displayAvatarURL()
            });

        const buttons = createLinkButtons([
            {
                label: "Adicionar a Nina",
                emoji: E("ui_add"),
                url: inviteUrl.toString()
            },
            {
                label: "Servidor de suporte",
                emoji: E("shield"),
                url: LINKS.suporte
            },
            {
                label: "Conhecer mais",
                emoji: E("globo"),
                url: LINKS.site
            }
        ]);

        return interaction.editReply({
            embeds: [embed],
            components: [buttons]
        });
    }
};
