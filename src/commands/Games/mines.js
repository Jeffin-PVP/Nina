const { randomBytes } = require("node:crypto");
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    SlashCommandBuilder
} = require("discord.js");
const EconomyRepository = require("../../database/repositories/EconomyRepository");
const EconomyManager = require("../../managers/EconomyManager");
const ui = require("../../utils/ui");
const { MIN_BET, MAX_BET, isValidBet, minesMultiplier } = require("../../utils/gambling");
const { refundFailedGameStart, settleGamePayout } = require("../../utils/gameWallet");

const TILE_COUNT = 16;
const GAME_TIMEOUT = 120_000;

function chooseBombs(count) {
    const positions = new Set();
    while (positions.size < count) positions.add(Math.floor(Math.random() * TILE_COUNT));
    return positions;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("mines")
        .setDescription("Abra casas, evite as minas e saque quando quiser.")
        .addIntegerOption(option => option
            .setName("aposta")
            .setDescription("Quantidade de Níqueis.")
            .setRequired(true)
            .setMinValue(MIN_BET)
            .setMaxValue(MAX_BET))
        .addIntegerOption(option => option
            .setName("minas")
            .setDescription("Quantidade de minas no tabuleiro 4×4.")
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(15)),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: "Mines só pode ser jogado em um servidor.", ephemeral: true });
        }
        const bet = interaction.options.getInteger("aposta");
        const bombCount = interaction.options.getInteger("minas");
        if (!isValidBet(bet)) {
            return interaction.reply({ embeds: [ui.error("A aposta precisa ser um valor inteiro válido.", "Aposta inválida", interaction)], ephemeral: true });
        }

        await interaction.deferReply();
        const stake = await EconomyRepository.applyGameWalletDelta(
            interaction.user.id, -bet, "MINES_BET", `Aposta no Mines: ${bet} Níqueis, ${bombCount} minas`
        );
        if (!stake.success) {
            return interaction.editReply({ embeds: [ui.error("Seu saldo não cobre essa aposta.", "Saldo insuficiente", interaction)] });
        }

        const bombPositions = chooseBombs(bombCount);
        const opened = new Set();
        const nonce = randomBytes(4).toString("hex");
        let closed = false;
        let busy = false;
        let timeoutPending = false;
        let collector;
        let message;

        const payoutNow = () => Math.floor(bet * minesMultiplier(TILE_COUNT, bombCount, opened.size));
        const components = (reveal = false) => {
            const rows = [];
            for (let rowIndex = 0; rowIndex < 4; rowIndex++) {
                const row = new ActionRowBuilder();
                for (let column = 0; column < 4; column++) {
                    const index = rowIndex * 4 + column;
                    const isBomb = bombPositions.has(index);
                    const isOpen = opened.has(index);
                    const shown = isOpen || reveal;
                    row.addComponents(new ButtonBuilder()
                        .setCustomId(`mines:${nonce}:${index}`)
                        .setLabel(shown ? (isBomb ? "💣" : "💎") : String(index + 1))
                        .setStyle(shown ? (isBomb ? ButtonStyle.Danger : ButtonStyle.Success) : ButtonStyle.Secondary)
                        .setDisabled(shown || reveal));
                }
                rows.push(row);
            }
            if (!reveal) {
                rows.push(new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`mines:${nonce}:cashout`)
                        .setLabel(`Sacar ${ui.num(payoutNow())} Níqueis`)
                        .setStyle(ButtonStyle.Success)
                        .setDisabled(opened.size === 0)
                ));
            }
            return rows;
        };
        const embed = (status = null) => {
            const multiplier = minesMultiplier(TILE_COUNT, bombCount, opened.size);
            return ui.titled(
                status?.won ? ui.COLORS.success : status ? ui.COLORS.error : ui.COLORS.game,
                "gamepad",
                status?.title || "Mines 4×4",
                `Minas: **${bombCount}** · Casas seguras abertas: **${opened.size}**\n` +
                `Multiplicador atual: **${multiplier.toFixed(2)}×** · Saque agora: **${ui.money(payoutNow())}**` +
                (status ? `\n\n${status.text}` : "\n\nAbra uma casa. Você pode sacar depois de encontrar pelo menos uma casa segura."),
                interaction
            );
        };
        const finish = async (status, payout) => {
            if (closed) return;
            closed = true;
            collector?.stop("finished");
            try {
                let finalStatus = status;
                if (payout > 0) {
                    const credit = await settleGamePayout(
                        interaction.user.id,
                        bet,
                        payout,
                        status.won ? "MINES_WIN" : "MINES_REFUND",
                        status.won ? `Saque no Mines: ${payout} Níqueis` : "Mines expirado; aposta devolvida"
                    );
                    if (!credit.success) {
                        finalStatus = {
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
                    embeds: [embed({
                        ...finalStatus,
                        text: `${finalStatus.text}\nSaldo atual: ${ui.money(profile.wallet)}`
                    })],
                    components: components(true)
                });
            } catch (error) {
                console.error("[Mines] Falha ao liquidar partida:", error);
                await message.edit({
                    embeds: [ui.error("Não foi possível confirmar o pagamento. Avise a equipe com o horário desta partida.", "Falha na liquidação", interaction)],
                    components: components(true)
                });
            }
        };
        const finishTimeout = async () => {
            if (closed) return;
            const payout = opened.size ? payoutNow() : bet;
            await finish(
                { won: payout > bet, title: "Partida encerrada por inatividade", text: `Saque automático: ${ui.money(payout)}.` },
                payout
            );
        };

        try {
            message = await interaction.editReply({ embeds: [embed()], components: components() });
        } catch (error) {
            await refundFailedGameStart(interaction.user.id, bet, "MINES", error);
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
                if (button.customId === `mines:${nonce}:cashout`) {
                    if (opened.size === 0) return;
                    return await finish(
                        { won: true, title: "Saque concluído!", text: `Você garantiu ${ui.money(payoutNow())}.` },
                        payoutNow()
                    );
                }

                const index = Number(button.customId.split(":").pop());
                if (!Number.isInteger(index) || index < 0 || index >= TILE_COUNT || opened.has(index)) return;
                if (bombPositions.has(index)) {
                    return await finish(
                        { won: false, title: "Você encontrou uma mina!", text: `Perdeu a aposta de ${ui.money(bet)}.` },
                        0
                    );
                }

                opened.add(index);
                if (opened.size === TILE_COUNT - bombCount) {
                    return await finish(
                        { won: true, title: "Tabuleiro limpo!", text: `Todas as casas seguras! Saque: ${ui.money(payoutNow())}.` },
                        payoutNow()
                    );
                }
                await message.edit({ embeds: [embed()], components: components() });
            } catch (error) {
                console.error("[Mines] Falha ao processar jogada:", error);
                if (!closed) {
                    closed = true;
                    collector.stop("error");
                    await message.edit({
                        embeds: [ui.error("A partida foi interrompida. Confira seu saldo antes de jogar novamente.", "Erro no Mines", interaction)],
                        components: components(true)
                    });
                }
            } finally {
                busy = false;
                if (timeoutPending && !closed) {
                    timeoutPending = false;
                    await finishTimeout().catch(error => {
                        console.error("[Mines] Falha ao resolver partida expirada:", error);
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
            await finishTimeout().catch(error => {
                console.error("[Mines] Falha ao resolver partida expirada:", error);
            });
        });
    }
};

module.exports.chooseBombs = chooseBombs;
