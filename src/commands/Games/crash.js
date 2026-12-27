const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    SlashCommandBuilder
} = require("discord.js");
const EconomyRepository = require("../../database/repositories/EconomyRepository");
const EconomyManager = require("../../managers/EconomyManager");
const ui = require("../../utils/ui");
const { MIN_BET, MAX_BET, isValidBet, crashPoint, crashMultiplier } = require("../../utils/gambling");
const { refundFailedGameStart, settleGamePayout } = require("../../utils/gameWallet");

const GAME_TIMEOUT = 60_000;

module.exports = {
    cooldown: 5,
    data: new SlashCommandBuilder()
        .setName("crash")
        .setDescription("Saque sua aposta antes que o multiplicador quebre.")
        .addIntegerOption(option => option
            .setName("aposta")
            .setDescription("Quantidade de Níqueis.")
            .setRequired(true)
            .setMinValue(MIN_BET)
            .setMaxValue(MAX_BET)),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: "Crash só pode ser jogado em um servidor.", ephemeral: true });
        }
        const bet = interaction.options.getInteger("aposta");
        if (!isValidBet(bet)) {
            return interaction.reply({ embeds: [ui.error("A aposta precisa ser um valor inteiro válido.", "Aposta inválida", interaction)], ephemeral: true });
        }

        await interaction.deferReply();
        const stake = await EconomyRepository.applyGameWalletDelta(
            interaction.user.id, -bet, "CRASH_BET", `Aposta no Crash: ${bet} Níqueis`
        );
        if (!stake.success) {
            return interaction.editReply({ embeds: [ui.error("Seu saldo não cobre essa aposta.", "Saldo insuficiente", interaction)] });
        }

        const crashAt = crashPoint();
        const startedAt = Date.now();
        let closed = false;
        let busy = false;
        let timeoutPending = false;
        let collector;
        let interval;
        let message;
        let lastRender = 0;
        const cashoutRow = () => new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId("crash:cashout")
                .setLabel("Sacar agora")
                .setStyle(ButtonStyle.Success)
                .setDisabled(closed)
        );
        const statusEmbed = (multiplier, result = null) => ui.titled(
            result?.won ? ui.COLORS.success : result ? ui.COLORS.error : ui.COLORS.game,
            "gamepad",
            result?.title || "Crash",
            `Multiplicador atual: **${multiplier.toFixed(2)}×**\n` +
            `Aposta: ${ui.money(bet)} · Saque estimado: ${ui.money(Math.floor(bet * multiplier))}` +
            (result ? `\n\n${result.text}` : "\n\nSaque antes de o multiplicador quebrar."),
            interaction
        );

        const finish = async (result, multiplier) => {
            if (closed) return;
            closed = true;
            clearInterval(interval);
            collector?.stop("finished");
            const payout = result.won ? Math.floor(bet * multiplier) : 0;
            try {
                let finalResult = result;
                if (payout > 0) {
                    const credit = await settleGamePayout(
                        interaction.user.id,
                        bet,
                        payout,
                        result.auto ? "CRASH_AUTO_CASHOUT" : "CRASH_WIN",
                        `Saque do Crash em ${multiplier.toFixed(2)}×: ${payout} Níqueis`
                    );
                    if (!credit.success) {
                        finalResult = {
                            won: false,
                            title: "Saque devolvido",
                            text: credit.reason === "database"
                                ? "O pagamento falhou; sua aposta foi devolvida."
                                : "O saldo atingiu o limite seguro; sua aposta foi devolvida."
                        };
                    }
                }
                const profile = await EconomyManager.getProfile(interaction.guildId, interaction.user.id);
                await message.edit({
                    embeds: [statusEmbed(multiplier, {
                        ...finalResult,
                        text: `${finalResult.text}\nSaldo atual: ${ui.money(profile.wallet)}`
                    })],
                    components: []
                });
            } catch (error) {
                console.error("[Crash] Falha ao liquidar partida:", error);
                await message.edit({
                    embeds: [ui.error("Não foi possível confirmar o pagamento. Avise a equipe com o horário desta partida.", "Falha na liquidação", interaction)],
                    components: []
                });
            }
        };
        const finishAfterTimeout = async () => {
            if (closed) return;
            const multiplier = crashMultiplier(Date.now() - startedAt);
            if (multiplier >= crashAt) {
                await finish(
                    { won: false, title: "Crash!", text: `A rodada expirou após o crash em **${crashAt.toFixed(2)}×**. Você perdeu ${ui.money(bet)}.` },
                    crashAt
                );
            } else {
                await finish(
                    { won: true, auto: true, title: "Saque automático", text: `A rodada terminou; você sacou em **${multiplier.toFixed(2)}×**.` },
                    multiplier
                );
            }
        };

        try {
            message = await interaction.editReply({
                embeds: [statusEmbed(1)],
                components: [cashoutRow()]
            });
        } catch (error) {
            await refundFailedGameStart(interaction.user.id, bet, "CRASH", error);
            return;
        }
        collector = message.createMessageComponentCollector({ time: GAME_TIMEOUT });
        collector.on("collect", async button => {
            if (button.user.id !== interaction.user.id) {
                return button.reply({ content: "Essa partida pertence a outra pessoa.", ephemeral: true });
            }
            if (busy || closed) return button.reply({ content: "Aguarde a jogada atual terminar.", ephemeral: true });
            busy = true;
            try {
                await button.deferUpdate();
                const multiplier = crashMultiplier(Date.now() - startedAt);
                if (multiplier >= crashAt) {
                    await finish(
                        { won: false, title: "Crash!", text: `O multiplicador quebrou em **${crashAt.toFixed(2)}×**. Você perdeu ${ui.money(bet)}.` },
                        crashAt
                    );
                } else {
                    await finish(
                        { won: true, title: "Saque concluído!", text: `Você sacou em **${multiplier.toFixed(2)}×** e recebeu ${ui.money(Math.floor(bet * multiplier))}.` },
                        multiplier
                    );
                }
            } catch (error) {
                console.error("[Crash] Falha ao processar saque:", error);
                if (!closed) {
                    closed = true;
                    clearInterval(interval);
                    collector.stop("error");
                    await message.edit({
                        embeds: [ui.error("A partida foi interrompida. Confira seu saldo antes de jogar novamente.", "Erro no Crash", interaction)],
                        components: []
                    });
                }
            } finally {
                busy = false;
                if (timeoutPending && !closed) {
                    timeoutPending = false;
                    await finishAfterTimeout().catch(error => {
                        console.error("[Crash] Falha ao resolver partida expirada:", error);
                    });
                }
            }
        });

        collector.on("end", async (_, reason) => {
            if (reason !== "time" || closed) return;
            if (busy) {
                timeoutPending = true;
                return;
            }
            await finishAfterTimeout().catch(error => {
                console.error("[Crash] Falha ao resolver partida expirada:", error);
            });
        });

        interval = setInterval(async () => {
            if (closed || busy) return;
            const multiplier = crashMultiplier(Date.now() - startedAt);
            if (multiplier >= crashAt) {
                await finish(
                    { won: false, title: "Crash!", text: `O multiplicador quebrou em **${crashAt.toFixed(2)}×**. Você perdeu ${ui.money(bet)}.` },
                    crashAt
                ).catch(error => console.error("[Crash] Falha ao encerrar rodada:", error));
                return;
            }
            if (Date.now() - lastRender < 1_500) return;
            lastRender = Date.now();
            try {
                await message.edit({ embeds: [statusEmbed(multiplier)], components: [cashoutRow()] });
            } catch (error) {
                console.error("[Crash] Falha ao atualizar o multiplicador:", error);
            }
        }, 200);
        interval.unref?.();
    }
};
