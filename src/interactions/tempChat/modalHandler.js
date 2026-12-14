const TempChatRepository = require("../../database/repositories/TempChatRepository");
const TempChatManager = require("../../managers/TempChatManager");
const ui = require("../../utils/ui");
const { MessageFlags } = require("discord.js");

async function execute(interaction) {
    const rooms = await TempChatRepository.getRoomsByOwner(interaction.guild.id, interaction.user.id);
    const room = rooms.find(item => interaction.guild.channels.cache.get(item.channel_id));
    const channel = room ? interaction.guild.channels.cache.get(room.channel_id) : null;
    if (!room || !channel) return ui.fail(interaction, "Você não possui um chat temporário ativo.", "TempChat");
    const config = await TempChatRepository.get(interaction.guild.id);
    const action = interaction.customId.endsWith(":rename") ? "rename" : "limit";
    if (!TempChatManager.canManageChat(interaction.member, room, config, action)) {
        return ui.fail(interaction, "Você não tem permissão para alterar este chat.", "Sem permissão");
    }

    if (interaction.customId === "tempchat_modal:rename") {
        const name = interaction.fields.getTextInputValue("name").replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 95);
        if (!name) return ui.caution(interaction, "Digite um nome válido.", "Nome inválido");
        await channel.setName(`💬 ${name}`);
        return ui.respond(interaction, ui.success(`O novo nome é **${channel.name}**.`, "Chat renomeado", interaction), { flags: MessageFlags.Ephemeral });
    }

    const value = Number.parseInt(interaction.fields.getTextInputValue("limit"), 10);
    if (!Number.isInteger(value) || value < 0 || value > config.max_limit) {
        return ui.caution(interaction, `O limite deve ficar entre 0 e ${config.max_limit}.`, "Limite inválido");
    }
    const topic = (channel.topic || "").replace(/ lim(?:ite):\d+/, "").trim();
    await channel.setTopic(`${topic} limite:${value}`);
    return ui.respond(interaction, ui.success(
        value === 0 ? "O chat agora está sem limite configurado." : `O limite agora é de ${value} pessoas.`,
        "Limite atualizado",
        interaction
    ), { flags: MessageFlags.Ephemeral });
}

module.exports = { execute };
