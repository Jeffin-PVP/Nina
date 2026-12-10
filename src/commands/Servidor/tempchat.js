const { SlashCommandBuilder, PermissionFlagsBits } = require("discord.js");
const ConfigPanelManager = require("../../managers/ConfigPanelManager");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("tempchat")
        .setDescription("Abre a configuração do TempChat.")
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

    async execute(interaction) {
        return ConfigPanelManager.show(interaction, "tempchat");
    }
};
