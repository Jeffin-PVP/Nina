const TempChatRepository = require("../../database/repositories/TempChatRepository");
const TempChatManager = require("../../managers/TempChatManager");
const ui = require("../../utils/ui");
const { MessageFlags } = require("discord.js");

async function execute(interaction) {
    const action = interaction.customId.split(":")[1];
    const rooms = await TempChatRepository.getRoomsByOwner(interaction.guild.id, interaction.user.id);
    const room = rooms.find(item => interaction.guild.channels.cache.get(item.channel_id));
    const channel = room ? interaction.guild.channels.cache.get(room.channel_id) : null;
    const config = await TempChatRepository.get(interaction.guild.id);
    const permission = action === "transfer" ? "transfer" : action === "invite" ? "invite" : "ban";
    if (!room || !channel || !TempChatManager.canManageChat(interaction.member, room, config, permission)) {
        return ui.fail(interaction, "Você não tem permissão para usar esta ação.", "Sem permissão");
    }

    const target = await interaction.guild.members.fetch(interaction.values[0]).catch(() => null);
    if (!target || target.user.bot) return ui.fail(interaction, "Selecione um membro válido.", "Membro inválido");
    if (TempChatManager.isUserProhibited(target, config)) {
        return ui.caution(interaction, "Este usuário está proibido pelo administrador.", "Ação bloqueada");
    }

    if (action === "invite") {
        const match = (channel.topic || "").match(/limite:(\d+)/);
        const limit = match ? Number(match[1]) : Number(config.default_limit || 0);
        if (limit > 0) {
            const invitedCount = channel.permissionOverwrites.cache.filter(overwrite =>
                overwrite.type === 1 &&
                overwrite.allow.has("ViewChannel") &&
                overwrite.id !== room.owner_id
            ).size;
            if (invitedCount >= limit) {
                return ui.caution(interaction, `Este chat atingiu o limite de ${limit} pessoas.`, "Limite atingido");
            }
        }
        await channel.permissionOverwrites.edit(target.id, {
            ViewChannel: true,
            SendMessages: true,
            ReadMessageHistory: true
        });
        await TempChatRepository.unbanUser(channel.id, target.id);
        return ui.respond(interaction, ui.success(`<@${target.id}> foi convidado para o chat.`, "Usuário convidado", interaction), { flags: MessageFlags.Ephemeral });
    }
    if (action === "ban") {
        await TempChatRepository.banUser(channel.id, interaction.guild.id, target.id);
        await channel.permissionOverwrites.edit(target.id, {
            ViewChannel: false,
            SendMessages: false
        });
        return ui.respond(interaction, ui.success(`<@${target.id}> foi bloqueado neste chat.`, "Usuário bloqueado", interaction), { flags: MessageFlags.Ephemeral });
    }
    if (action === "unban") {
        await TempChatRepository.unbanUser(channel.id, target.id);
        await channel.permissionOverwrites.delete(target.id).catch(() => {});
        return ui.respond(interaction, ui.success(`<@${target.id}> foi desbloqueado neste chat.`, "Usuário desbloqueado", interaction), { flags: MessageFlags.Ephemeral });
    }
    if (action === "transfer") {
        await TempChatManager.transferOwnership(channel, room.owner_id, target);
        return ui.respond(interaction, ui.success(`Agora <@${target.id}> é o dono deste chat.`, "Propriedade transferida", interaction), { flags: MessageFlags.Ephemeral });
    }
}

module.exports = { execute };
