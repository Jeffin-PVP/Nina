const { SlashCommandBuilder } = require("discord.js");
const GroqTranslationService = require("../../services/GroqTranslationService");
const AiProviderManager = require("../../ai/AiProviderManager");

const MAX_DISCORD_MESSAGE_LENGTH = 2000;

function splitPlainText(value) {
    const characters = Array.from(value);
    const chunks = [];

    while (characters.length) {
        let splitAt = 0;
        let length = 0;
        while (
            splitAt < characters.length &&
            length + characters[splitAt].length <= MAX_DISCORD_MESSAGE_LENGTH
        ) {
            length += characters[splitAt].length;
            splitAt++;
        }

        if (splitAt === characters.length) {
            chunks.push(characters.join(""));
            break;
        }

        for (let index = splitAt; index > Math.floor(splitAt * 0.7); index--) {
            if (/\s/.test(characters[index - 1])) {
                splitAt = index;
                break;
            }
        }
        chunks.push(characters.splice(0, splitAt).join(""));
    }

    return chunks;
}

function createTranslationCommand(commandName, privateReply = false) {
    return {
        data: new SlashCommandBuilder()
            .setName(commandName)
            .setDescription("Traduz um texto para o idioma escolhido.")
            .addStringOption(option =>
                option.setName("texto")
                    .setDescription("Texto que você quer traduzir.")
                    .setRequired(true)
                    .setMaxLength(4000)
            )
            .addStringOption(option =>
                option.setName("idioma")
                    .setDescription("Idioma para o qual deseja traduzir.")
                    .setRequired(true)
                    .addChoices(...GroqTranslationService.LANGUAGES.map(language => ({
                        name: language.name,
                        value: language.code
                    })))
            ),
        cooldown: 5,

        async execute(interaction) {
            const text = interaction.options.getString("texto", true).trim();
            const targetCode = interaction.options.getString("idioma", true);
            const target = GroqTranslationService.getLanguage(targetCode);

            if (!text) {
                return interaction.reply({
                    content: "Digite o texto que deseja traduzir.",
                    ephemeral: true
                });
            }

            if (!target) {
                return interaction.reply({
                    content: "Escolha um idioma de destino válido.",
                    ephemeral: true
                });
            }

            const apiAvailable = interaction.guildId
                ? await AiProviderManager.isAvailable(interaction.guildId, "translation")
                : GroqTranslationService.isConfigured();
            if (!apiAvailable) {
                return interaction.reply({
                    content: "O serviço de tradução está indisponível. Ative a IA do servidor e configure uma API em `/config` → Inteligência Artificial.",
                    ephemeral: true
                });
            }

            await interaction.deferReply({ ephemeral: privateReply });

            let result;
            try {
                result = await GroqTranslationService.translateToLanguage(
                    text,
                    targetCode,
                    {
                        maxTokens: 4096,
                        guildId: interaction.guildId,
                        feature: "translation"
                    }
                );
            } catch (error) {
                console.error(`[${commandName}] Falha para ${interaction.user.id}:`, error.message);
                return interaction.editReply({
                    content: "Não consegui traduzir o texto agora. Tente novamente em instantes.",
                    allowedMentions: { parse: [] }
                });
            }

            const heading = result.alreadyInTargetLanguage
                ? `O texto já está em **${target.name}**:`
                : `Tradução para **${target.name}**:`;
            const chunks = splitPlainText(`${heading}\n${result.translatedText}`);

            await interaction.editReply({
                content: chunks[0],
                allowedMentions: { parse: [] }
            });

            for (const chunk of chunks.slice(1)) {
                await interaction.followUp({
                    content: chunk,
                    ephemeral: privateReply,
                    allowedMentions: { parse: [] }
                });
            }
        }
    };
}

const command = createTranslationCommand("traduzir");
command.createTranslationCommand = createTranslationCommand;

module.exports = command;
