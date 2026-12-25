const {
    Events
} = require("discord.js");

const ui = require("../utils/ui");
const GlobalBanManager = require("../managers/GlobalBanManager");

const CommandManager =
    require("../managers/CommandManager");

const modalSubmit =
    require("../interactions/modalSubmit");

const ContainerManager =
    require("../managers/ContainerManager");

const embedButtons =
    require("../interactions/embed/buttonHandler");

const embedModals =
    require("../interactions/embed/modalHandler");

const embedChannel =
    require("../interactions/embed/channelHandler");

const ticketButtons =
    require("../interactions/tickets/buttonHandler");

const autoroleButtons =
    require("../interactions/autorole/buttonHandler");

const criarServidorModal =
    require("../interactions/criarServidor/modalHandler");

const criarServidorButtons =
    require("../interactions/criarServidor/buttonHandler");

const giveawayButtons =
    require("../interactions/giveaway/buttonHandler");

const configPanel =
    require("../interactions/config/panelHandler");

const tempVoiceButtons =
    require("../interactions/tempVoice/buttonHandler");

const tempVoiceModals =
    require("../interactions/tempVoice/modalHandler");

const tempVoiceUsers =
    require("../interactions/tempVoice/userSelectHandler");

const tempChatButtons =
    require("../interactions/tempChat/buttonHandler");
const tempChatModals =
    require("../interactions/tempChat/modalHandler");
const tempChatUsers =
    require("../interactions/tempChat/userSelectHandler");

const voiceRecording =
    require("../interactions/voiceRecording/handler");

const amongUs = require("../managers/AmongUsAnnouncementManager");
const VerificationManager = require("../managers/VerificationManager");
const backupButtons = require("../interactions/backup/buttonHandler");
const moderationConfirm = require("../interactions/moderation/confirmAction");
const aiConfirm = require("../interactions/ai/confirmAction");
const formInteractions = require("../interactions/forms/handler");

module.exports = {

    name: Events.InteractionCreate,

    async execute(interaction) {

        try {

            // Usuário banido globalmente não pode usar comandos nem interações da Nina.
            if (interaction.user && await GlobalBanManager.isBanned(interaction.user.id)) {

                if (interaction.isChatInputCommand() || interaction.isButton() || interaction.isAnySelectMenu() || interaction.isModalSubmit()) {
                    return ui.respond(
                        interaction,
                        ui.error(
                            "Sua conta está bloqueada de usar a Nina globalmente.",
                            "Acesso bloqueado",
                            interaction
                        ),
                        { ephemeral: true }
                    );
                }

                return;
            }

            /*
            =========================
                MODAIS
            =========================
            */

            if (interaction.isModalSubmit()) {

                if (interaction.customId.startsWith("forms:")) {
                    return formInteractions.handleModal(interaction);
                }

                if (interaction.customId.startsWith("config_submit:")) {
                    return configPanel.modal(interaction);
                }

                if (interaction.customId.startsWith("container_modal:")) {

                    return ContainerManager.handleModal(interaction);

                }

                if (interaction.customId.startsWith("embed_")) {

                    return embedModals.execute(interaction);

                }

                if (interaction.customId === "criarservidor_modal") {

                    return criarServidorModal.execute(interaction);

                }

                if (interaction.customId.startsWith("tempvoice_modal:")) {

                    return tempVoiceModals.execute(interaction);

                }
                if (interaction.customId.startsWith("tempchat_modal:")) {
                    return tempChatModals.execute(interaction);
                }

                if (interaction.customId.startsWith("verify:")) {
                    return VerificationManager.handleModal(interaction);
                }
                if (interaction.customId.startsWith("amongus_modal:")) {
                    return amongUs.handleModal(interaction);
                }

                return modalSubmit.execute(interaction);

            }

            /*
            =========================
                BOTÕES
            =========================
            */

            if (interaction.isButton()) {

                if (interaction.customId.startsWith("forms:")) {
                    return formInteractions.handleButton(interaction);
                }

                if (interaction.customId.startsWith("config_")) {
                    return configPanel.execute(interaction);
                }

                if (interaction.customId.startsWith("container:")) {

                    return ContainerManager.handleButton(interaction);

                }

                if (interaction.customId.startsWith("ticket_")) {

                    return ticketButtons.execute(interaction);

                }

                if (interaction.customId.startsWith("selfrole_")) {

                    return autoroleButtons.execute(interaction);

                }

                if (interaction.customId.startsWith("criarservidor_")) {

                    return criarServidorButtons.execute(interaction);

                }

                if (interaction.customId.startsWith("giveaway_")) {

                    return giveawayButtons.execute(interaction);

                }

                if (interaction.customId.startsWith("verify:")) {
                    return VerificationManager.handleButton(interaction);
                }
                if (interaction.customId.startsWith("backup:")) {
                    return backupButtons.execute(interaction);
                }
                if (interaction.customId.startsWith("modconfirm:")) {
                    return moderationConfirm.execute(interaction);
                }
                if (interaction.customId.startsWith("ai_confirm:")) {
                    return aiConfirm.execute(interaction);
                }
                if (interaction.customId.startsWith("voicerec:")) {
                    return voiceRecording.execute(interaction);
                }

                if (interaction.customId.startsWith("tempvoice:")) {

                    return tempVoiceButtons.execute(interaction);

                }
                if (interaction.customId.startsWith("tempchat:")) {
                    return tempChatButtons.execute(interaction);
                }

                if (interaction.customId.startsWith("amongus:")) {
                    if (interaction.customId.startsWith("amongus:code:")) return amongUs.showCode(interaction);
                    return amongUs.handleButton(interaction);
                }

                return embedButtons.execute(interaction);

            }

            /*
            =========================
                SELECT MENU
            =========================
            */

            if (interaction.isChannelSelectMenu()) {

                if (interaction.customId.startsWith("amongus:channel:")) return amongUs.handleSelect(interaction);

                if (interaction.customId.startsWith("config_channel:")) {
                    return configPanel.execute(interaction);
                }
                if (interaction.customId.startsWith("config_global_translate:")) {
                    return configPanel.execute(interaction);
                }

                return embedChannel.execute(interaction);

            }

            if (interaction.isRoleSelectMenu()) {

                if (interaction.customId.startsWith("amongus:role:")) return amongUs.handleSelect(interaction);

                if (interaction.customId.startsWith("config_role:")) {
                    return configPanel.execute(interaction);
                }

                return;

            }

            if (interaction.isUserSelectMenu()) {

                if (interaction.customId.startsWith("config_user:")) {
                    return configPanel.execute(interaction);
                }
                if (interaction.customId.startsWith("tempvoice_select:")) {
                    return tempVoiceUsers.execute(interaction);
                }
                if (interaction.customId.startsWith("tempchat_select:")) {
                    return tempChatUsers.execute(interaction);
                }

                return;

            }

            if (interaction.isStringSelectMenu()) {

                if (interaction.customId.startsWith("forms:")) {
                    return formInteractions.handleSelect(interaction);
                }

                if (interaction.customId.startsWith("ticket_")) {
                    return ticketButtons.execute(interaction);
                }

                if (interaction.customId === "voicerec_select:pick") {
                    return voiceRecording.select(interaction);
                }

                // Todo select de texto do painel /config começa com "config_": roteia pelo prefixo
                // (antes era uma lista fixa e o menu de modo dos tickets ficava de fora).
                if (interaction.customId.startsWith("config_")) {
                    return configPanel.execute(interaction);
                }

                return;

            }

            /*
            =========================
                COMANDOS
            =========================
            */

            if (!interaction.isChatInputCommand())
                return;

            return CommandManager.execute(interaction);

        } catch (error) {

            if (error?.code === 10003 || error?.code === 10062) {
                return;
            }

            console.error("Erro na interação:", error);

            try {

                // ui.respond escolhe reply / editReply / followUp conforme o estado da interação
                await ui.respond(
                    interaction,
                    ui.error(
                        "Algo deu errado ao processar isso. Tente de novo em instantes; se continuar, avise um administrador.",
                        "Ocorreu um erro",
                        interaction
                    ),
                    { ephemeral: true }
                );

            } catch (replyError) {

                // Sem isso o usuário só veria "a Nina não respondeu a tempo" e o motivo sumiria.
                console.error("Falha ao enviar a resposta de erro da interação:", replyError);

            }

        }

    }

};