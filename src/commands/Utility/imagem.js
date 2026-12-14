const {
    SlashCommandBuilder,
    ChannelType,
    InteractionContextType,
    PermissionFlagsBits,
    AttachmentBuilder,
    MessageFlags
} = require("discord.js");

const ui = require("../../utils/ui");
const SafeFetch = require("../../utils/safeFetch");

const IMAGE_TYPES = new Set([
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp"
]);

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

function safeFilename(name) {
    const cleaned = String(name || "imagem")
        .replace(/[\\/\0-\x1f\x7f]/g, "_")
        .slice(0, 100);

    return cleaned || "imagem";
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("imagem")
        .setDescription("Envia uma imagem escolhida por você.")
        .setContexts(InteractionContextType.Guild)
        .addAttachmentOption(option =>
            option
                .setName("imagem")
                .setDescription("Imagem PNG, JPEG, GIF ou WebP.")
                .setRequired(true)
        )
        .addChannelOption(option =>
            option
                .setName("canal")
                .setDescription("Canal de destino (padrão: canal atual).")
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(false)
        ),

    async execute(interaction) {
        const attachment = interaction.options.getAttachment("imagem", true);
        const channel = interaction.options.getChannel("canal") ?? interaction.channel;

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const contentType = String(attachment.contentType || "")
            .split(";")[0]
            .trim()
            .toLowerCase();

        if (!IMAGE_TYPES.has(contentType)) {
            return ui.caution(
                interaction,
                "Envie uma imagem PNG, JPEG, GIF ou WebP.",
                "Arquivo não suportado"
            );
        }

        if (attachment.size > MAX_IMAGE_BYTES) {
            return ui.caution(
                interaction,
                "A imagem pode ter no máximo 25 MB.",
                "Imagem muito grande"
            );
        }

        if (!channel?.isTextBased?.() || typeof channel.send !== "function") {
            return ui.caution(
                interaction,
                "Escolha um canal de texto válido.",
                "Canal inválido"
            );
        }

        const memberPermissions = channel.permissionsFor(interaction.member);

        if (!memberPermissions?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages
        ])) {
            return ui.caution(
                interaction,
                `Você precisa conseguir ver e enviar mensagens em ${channel}.`,
                "Sem permissão"
            );
        }

        const botMember = await interaction.guild.members.fetchMe();
        const botPermissions = channel.permissionsFor(botMember);

        if (!botPermissions?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.AttachFiles
        ])) {
            return ui.caution(
                interaction,
                `Preciso de permissão para ver ${channel}, enviar mensagens e anexar arquivos.`,
                "Faltam permissões"
            );
        }

        let image;

        try {
            image = await SafeFetch.fetchBuffer(attachment.url, {
                maxBytes: MAX_IMAGE_BYTES
            });
        } catch (error) {
            console.error("[/imagem] Falha ao baixar o anexo:", error);
            return ui.fail(
                interaction,
                `Não consegui baixar a imagem: ${error.message}`,
                "Falha ao carregar imagem"
            );
        }

        try {
            await channel.send({
                files: [
                    new AttachmentBuilder(image, {
                        name: safeFilename(attachment.name)
                    })
                ],
                allowedMentions: { parse: [] }
            });
        } catch (error) {
            console.error("[/imagem] Falha ao enviar a imagem:", error);
            return ui.fail(
                interaction,
                "Não consegui enviar a imagem. Verifique o limite de anexos e as permissões do canal.",
                "Falha ao enviar imagem"
            );
        }

        return ui.ok(
            interaction,
            `Imagem enviada em ${channel}.`,
            "Imagem enviada"
        );
    }
};
