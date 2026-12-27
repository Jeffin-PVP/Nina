const { SlashCommandBuilder } = require("discord.js");
const EconomyManager = require("../../managers/EconomyManager");
const EconomyRepository = require("../../database/repositories/EconomyRepository");
const ui = require("../../utils/ui");
const { MIN_BET, MAX_BET, isValidBet, rouletteColor, roulettePayout } = require("../../utils/gambling");
const { settleGamePayout } = require("../../utils/gameWallet");

module.exports = {
    cooldown: 3,
    data: new SlashCommandBuilder()
        .setName("roulette")
        .setDescription("Aposte na roleta europeia de 0 a 36.")
        .addIntegerOption(option => option
            .setName("aposta")
            .setDescription("Quantidade de Níqueis.")
            .setRequired(true)
            .setMinValue(MIN_BET)
            .setMaxValue(MAX_BET))
        .addStringOption(option => option
            .setName("tipo")
            .setDescription("Cor, paridade ou número.")
            .setRequired(true)
            .addChoices(
                { name: "Vermelho", value: "vermelho" },
                { name: "Preto", value: "preto" },
                { name: "Par", value: "par" },
                { name: "Ímpar", value: "impar" },
                { name: "Número exato", value: "numero" }
            ))
        .addIntegerOption(option => option
            .setName("numero")
            .setDescription("Número escolhido (necessário para número exato).")
            .setMinValue(0)
            .setMaxValue(36)),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: "A roleta só pode ser jogada em um servidor.", ephemeral: true });
        }
        const bet = interaction.options.getInteger("aposta");
        const choice = interaction.options.getString("tipo");
        const number = interaction.options.getInteger("numero");
        if (!isValidBet(bet)) {
            return interaction.reply({ embeds: [ui.error("A aposta precisa ser um valor inteiro válido.", "Aposta inválida", interaction)], ephemeral: true });
        }
        if (choice === "numero" && number === null) {
            return interaction.reply({ embeds: [ui.error("Informe o número exato entre 0 e 36.", "Falta o número", interaction)], ephemeral: true });
        }

        await interaction.deferReply();
        const stake = await EconomyRepository.applyGameWalletDelta(
            interaction.user.id, -bet, "ROULETTE_BET", `Aposta na roleta: ${bet} Níqueis`
        );
        if (!stake.success) {
            return interaction.editReply({ embeds: [ui.error("Seu saldo não cobre essa aposta.", "Saldo insuficiente", interaction)] });
        }

        const result = Math.floor(Math.random() * 37);
        const color = rouletteColor(result);
        const payout = roulettePayout(bet, choice, number, result);
        const won = payout > 0;
        let payoutReturned = false;
        let payoutError = false;
        if (payout) {
            const credit = await settleGamePayout(
                interaction.user.id, bet, payout, "ROULETTE_WIN", `Prêmio da roleta: ${payout} Níqueis`
            );
            payoutReturned = !credit.success;
            payoutError = credit.reason === "database";
        }

        const profile = await EconomyManager.getProfile(interaction.guildId, interaction.user.id);
        const detail = choice === "numero"
            ? `Você apostou no **${number}**.`
            : `Você apostou em **${choice}**.`;
        const embed = ui.titled(
            payoutReturned ? ui.COLORS.warn : won ? ui.COLORS.success : ui.COLORS.error,
            payoutReturned ? "clock" : won ? "trophy" : "dice",
            payoutReturned ? "Prêmio devolvido" : won ? "Roleta: você venceu!" : "Roleta: você perdeu",
            `A roleta caiu em **${result} — ${color}**.\n${detail}\n\n` +
            (payoutReturned ? `${payoutError ? "O pagamento falhou" : "O saldo atingiu o limite seguro"}; sua aposta de ${ui.money(bet)} foi devolvida.`
                : won ? `Prêmio: ${ui.money(payout)}.` : `Perda: ${ui.money(bet)}.`),
            interaction
        ).addFields({ name: "Carteira", value: ui.money(profile.wallet), inline: true });
        return interaction.editReply({ embeds: [embed] });
    }
};
