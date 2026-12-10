const {
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    LabelBuilder,
    UserSelectMenuBuilder,
    ActionRowBuilder,
    MessageFlags
} = require("discord.js");

const TempChatRepository = require("../../database/repositories/TempChatRepository");
const TempChatManager = require("../../managers/TempChatManager");
const ui = require("../../utils/ui");

async function getRoom(interaction, action = null) {
    const rooms = await TempChatRepository.getRoomsByOwner(interaction.guild.id, interaction.user.id);
    const roomRecord = rooms.find(room => interaction.guild.channels.cache.get(room.channel_id));
    const channel = roomRecord ? interaction.guild.channels.cache.get(roomRecord.channel_id) : null;
    const room = roomRecord || null;
    if (!room) {
        await ui.fail(interaction, "Você não possui um chat temporário ativo.", "Chat temporário");
        return null;
    }
    const config = await TempChatRepository.get(interaction.guild.id);
    if (action && !TempChatManager.canManageChat(interaction.member, room, config, action)) {
        await ui.caution(interaction, "Você não tem permissão para gerenciar este chat.", "Sem permissão");
        return null;
    }
    return { room, channel, config };
}

function userSelect(customId, placeholder) {
    return new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
            .setCustomId(customId)
            .setPlaceholder(placeholder)
            .setMinValues(1)
            .setMaxValues(1)
    );
}

async function execute(interaction) {
    const action = interaction.customId.split(":")[1];

    if (action === "create") {
        const result = await TempChatManager.createRoom(interaction);
        if (!result.ok) return ui.caution(interaction, result.message, "TempChat");
        return ui.respond(interaction, ui.success(
            result.existing
                ? `Seu chat existente é ${result.channel}.`
                : `Seu chat ${result.channel} foi criado.`,
            "Chat temporário",
            interaction
        ), { flags: MessageFlags.Ephemeral });
    }

    if (action === "lock") {
        const data = await getRoom(interaction, "lock");
        if (!data) return;
        const locked = !!data.room.locked;
        await data.channel.permissionOverwrites.edit(data.channel.guild.roles.everyone, {
            ViewChannel: locked
        });
        await TempChatRepository.setRoom(data.channel.id, { locked: locked ? 0 : 1 });
        return ui.respond(interaction, ui.success(
            locked ? "O chat foi desbloqueado." : "Novos usuários não podem visualizar o chat.",
            locked ? "Chat desbloqueado" : "Chat bloqueado",
            interaction
        ), { flags: MessageFlags.Ephemeral });
    }

    if (action === "rename") {
        const data = await getRoom(interaction, "rename");
        if (!data) return;
        const modal = new ModalBuilder().setCustomId("tempchat_modal:rename").setTitle("Renomear chat");
        const input = new TextInputBuilder()
            .setCustomId("name")
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(90)
            .setValue(data.channel.name.replace(/^💬\s*/, ""));
        modal.addLabelComponents(new LabelBuilder().setLabel("Nome do chat").setTextInputComponent(input));
        return interaction.showModal(modal);
    }

    if (action === "limit") {
        const data = await getRoom(interaction, "limit");
        if (!data) return;
        const modal = new ModalBuilder().setCustomId("tempchat_modal:limit").setTitle("Limite do chat");
        const input = new TextInputBuilder()
            .setCustomId("limit")
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(2)
            .setPlaceholder("0 = controle por convite")
            .setValue(String(Math.max(0, data.channel.topic?.match(/limite:(\d+)/)?.[1] || 0)));
        modal.addLabelComponents(new LabelBuilder().setLabel("Limite de pessoas (0 a 99)").setTextInputComponent(input));
        return interaction.showModal(modal);
    }

    if (["invite", "ban", "unban", "transfer"].includes(action)) {
        const permission = action === "transfer" ? "transfer" : action === "invite" ? "invite" : "ban";
        const data = await getRoom(interaction, permission);
        if (!data) return;
        const labels = {
            invite: ["tempchat_select:invite", "Selecione quem será convidado"],
            ban: ["tempchat_select:ban", "Selecione quem será bloqueado"],
            unban: ["tempchat_select:unban", "Selecione quem será desbloqueado"],
            transfer: ["tempchat_select:transfer", "Selecione o novo dono"]
        };
        const [customId, placeholder] = labels[action];
        return interaction.reply({
            content: "Selecione um membro para continuar.",
            components: [userSelect(customId, placeholder)],
            flags: MessageFlags.Ephemeral
        });
    }

    if (action === "renew") {
        const data = await getRoom(interaction);
        if (!data) return;
        const expiresAt = new Date(Date.now() + data.config.default_duration * 60 * 1000).toISOString();
        await TempChatRepository.setRoom(data.channel.id, { expires_at: expiresAt });
        return ui.respond(interaction, ui.success(
            `O chat foi renovado por ${data.config.default_duration} minutos.`,
            "Chat renovado",
            interaction
        ), { flags: MessageFlags.Ephemeral });
    }

    if (action === "delete") {
        const data = await getRoom(interaction, "delete");
        if (!data) return;
        await TempChatRepository.removeRoom(data.channel.id);
        await data.channel.delete("Chat temporário excluído pelo dono").catch(() => {});
        return interaction.reply({ content: "🗑️ Seu chat temporário foi excluído.", flags: MessageFlags.Ephemeral });
    }
}

module.exports = { execute };
