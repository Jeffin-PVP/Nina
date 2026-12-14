const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
    InteractionContextType,
    MessageFlags,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require("discord.js");

const LINKS = require("../../config/links");
const CanvasManager = require("../../managers/CanvasManager");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("canvas")
        .setDescription("Abre um editor para criar e publicar uma imagem.")
        .setContexts(InteractionContextType.Guild)
        .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages)
        .addChannelOption(option =>
            option
                .setName("canal")
                .setDescription("Canal onde a imagem será publicada.")
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(true)
        ),

    cooldown: 5,

    async execute(interaction) {
        const channel = interaction.options.getChannel("canal", true);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const member =
            interaction.guild.members.cache.get(interaction.user.id) ||
            await interaction.guild.members.fetch(interaction.user.id);
        const memberPermissions = channel.permissionsFor(member);

        if (!memberPermissions?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages
        ])) {
            return interaction.editReply({
                content: "Você precisa conseguir ver e enviar mensagens no canal escolhido."
            });
        }

        const botPermissions = channel.permissionsFor(interaction.client.user);

        if (!botPermissions?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.AttachFiles
        ])) {
            return interaction.editReply({
                content: "A Nina precisa de permissões para ver o canal, enviar mensagens e anexar arquivos."
            });
        }

        const token = CanvasManager.createSession({
            guildId: interaction.guildId,
            channelId: channel.id
        });

        const editorUrl = new URL(LINKS.canvas);
        editorUrl.hash = token;

        return interaction.editReply({
            content: `Seu editor está pronto para publicar em ${channel}. O link expira em 15 minutos e só pode ser usado uma vez.`,
            components: [
                new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setLabel("Abrir editor")
                        .setStyle(ButtonStyle.Link)
                        .setURL(editorUrl.toString())
                )
            ]
        });
    }
};
