const { SlashCommandBuilder } = require("discord.js");
const EconomyManager = require("../../managers/EconomyManager");
const EconomyRepository = require("../../database/repositories/EconomyRepository");
const ui = require("../../utils/ui");
const { MIN_BET, MAX_BET, isValidBet } = require("../../utils/gambling");
const { settleGamePayout } = require("../../utils/gameWallet");

module.exports = {
    cooldown: 3,
    data: new SlashCommandBuilder()
        .setName("dice")
        .setDescription("Aposte em um resultado de 1 a 6 no dado.")
        .addIntegerOption(option => option
            .setName("aposta")
            .setDescription("Quantidade de Níqueis.")
            .setRequired(true)
            .setMinValue(MIN_BET)
            .setMaxValue(MAX_BET))
        .addIntegerOption(option => option
            .setName("numero")
            .setDescription("Resultado escolhido.")
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(6)),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: "O dado só pode ser jogado em um servidor.", ephemeral: true });
        }
        const bet = interaction.options.getInteger("aposta");
        const guess = interaction.options.getInteger("numero");
        if (!isValidBet(bet)) {
            return interaction.reply({ embeds: [ui.error("A aposta precisa ser um valor inteiro válido.", "Aposta inválida", interaction)], ephemeral: true });
        }

        await interaction.deferReply();
        const stake = await EconomyRepository.applyGameWalletDelta(
            interaction.user.id, -bet, "DICE_BET", `Aposta no dado: ${bet} Níqueis`
        );
        if (!stake.success) {
            return interaction.editReply({ embeds: [ui.error("Seu saldo não cobre essa aposta.", "Saldo insuficiente", interaction)] });
        }

        const result = Math.floor(Math.random() * 6) + 1;
        const won = result === guess;
        const payout = won ? bet * 5 : 0;
        let payoutReturned = false;
        let payoutError = false;
        if (payout) {
            const credit = await settleGamePayout(
                interaction.user.id, bet, payout, "DICE_WIN", `Prêmio do dado: ${payout} Níqueis`
            );
            payoutReturned = !credit.success;
            payoutError = credit.reason === "database";
        }

        const profile = await EconomyManager.getProfile(interaction.guildId, interaction.user.id);
        const embed = ui.titled(
            payoutReturned ? ui.COLORS.warn : won ? ui.COLORS.success : ui.COLORS.error,
            payoutReturned ? "clock" : won ? "trophy" : "dice",
            payoutReturned ? "Prêmio devolvido" : won ? "Dado: você venceu!" : "Dado: você perdeu",
            `Saiu **${result}** e seu palpite foi **${guess}**.\n\n` +
            (payoutReturned ? `${payoutError ? "O pagamento falhou" : "O saldo atingiu o limite seguro"}; sua aposta de ${ui.money(bet)} foi devolvida.`
                : won ? `Prêmio: ${ui.money(payout)} (5× a aposta).` : `Perda: ${ui.money(bet)}.`),
            interaction
        ).addFields({ name: "Carteira", value: ui.money(profile.wallet), inline: true });
        return interaction.editReply({ embeds: [embed] });
    }
};
