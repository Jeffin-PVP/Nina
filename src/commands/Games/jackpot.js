const { randomBytes } = require("node:crypto");
const {
    SlashCommandBuilder
} = require("discord.js");
const EconomyRepository = require("../../database/repositories/EconomyRepository");
const ui = require("../../utils/ui");
const { MIN_BET, MAX_BET, isValidBet, pickWeighted } = require("../../utils/gambling");

const ROUND_MS = 60_000;
const rounds = new Map();
let recoveredInterruptedRounds = false;

function summary(round) {
    return ui.titled(
        ui.COLORS.game,
        "trophy",
        "Jackpot aberto!",
        `Pote atual: ${ui.money(round.total)}\n` +
        `Participantes: **${round.entries.size}**\n` +
        `A rodada termina ${ui.ts(round.endsAt)}.\n` +
        `Entre uma vez com \`/jackpot aposta\`. A chance de ganhar é proporcional à aposta.`,
        round.interaction
    );
}

async function refundRound(round) {
    const refund = await EconomyRepository.refundJackpotRound(round.roundId);
    if (!refund.success) throw new Error(`Não foi possível devolver as apostas do jackpot ${round.roundId}.`);
}

function retainForRefund(guildId, round) {
    round.closed = true;
    round.recoveryPending = true;
    round.timer = null;
    rounds.set(guildId, round);
}

async function finishRound(guildId, round) {
    if (round.closed) return;
    if (round.busy) {
        round.timer = setTimeout(() => finishRound(guildId, round), 500);
        round.timer.unref?.();
        return;
    }

    round.closed = true;
    rounds.delete(guildId);
    if (round.entries.size < 2) {
        try {
            await refundRound(round);
        } catch (error) {
            console.error("[Jackpot] Falha ao devolver aposta:", error);
            retainForRefund(guildId, round);
            await round.message.edit({ content: "O jackpot foi cancelado, mas não foi possível devolver a aposta. Avise a equipe.", components: [] }).catch(() => {});
            return;
        }
        await round.message.edit({
            embeds: [ui.titled(ui.COLORS.warn, "clock", "Jackpot cancelado", "Não houve participantes suficientes. A aposta foi devolvida.", round.interaction)],
            components: []
        }).catch(error => console.error("[Jackpot] Falha ao atualizar rodada cancelada:", error));
        return;
    }

    const winner = pickWeighted(
        [...round.entries].map(([userId, weight]) => ({ userId, weight }))
    );
    let payout;
    try {
        payout = await EconomyRepository.settleJackpot(round.roundId, winner.userId);
        if (!payout.success) throw new Error("O prêmio excederia o limite seguro do saldo.");
    } catch (error) {
        console.error("[Jackpot] Falha ao entregar o prêmio:", error);
        try {
            await refundRound(round);
        } catch (refundError) {
            console.error("[Jackpot] Falha ao devolver apostas:", refundError);
            retainForRefund(guildId, round);
            await round.message.edit({ content: "Falha na liquidação e na devolução das apostas. Avise a equipe.", components: [] }).catch(() => {});
            return;
        }
        await round.message.edit({
            embeds: [ui.error("Não foi possível creditar o prêmio. Todas as apostas foram devolvidas.", "Jackpot cancelado", round.interaction)],
            components: []
        }).catch(editError => {
            console.error("[Jackpot] Falha ao anunciar o reembolso:", editError);
        });
        return;
    }
    await round.message.edit({
        embeds: [ui.titled(
            ui.COLORS.success,
            "trophy",
            "Jackpot encerrado!",
            `<@${winner.userId}> ganhou o pote de **${ui.money(payout.payout)}**!\n` +
            `Participantes: **${payout.participants}**.`,
            round.interaction
        )],
        components: []
    }).catch(error => console.error("[Jackpot] Falha ao anunciar o prêmio já entregue:", error));
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("jackpot")
        .setDescription("Entre no jackpot coletivo do servidor.")
        .addIntegerOption(option => option
            .setName("aposta")
            .setDescription("Quantidade de Níqueis para entrar no pote.")
            .setRequired(true)
            .setMinValue(MIN_BET)
            .setMaxValue(MAX_BET)),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: "O jackpot só pode ser jogado em um servidor.", ephemeral: true });
        }
        if (!recoveredInterruptedRounds) {
            try {
                await EconomyRepository.refundInterruptedJackpots();
                recoveredInterruptedRounds = true;
            } catch (error) {
                console.error("[Jackpot] Falha ao recuperar rodadas interrompidas:", error);
                return interaction.reply({
                    content: "Não consegui recuperar as apostas de uma rodada anterior. Avise a equipe antes de iniciar outro jackpot.",
                    ephemeral: true
                });
            }
        }
        const bet = interaction.options.getInteger("aposta");
        if (!isValidBet(bet)) {
            return interaction.reply({ embeds: [ui.error("A aposta precisa ser um valor inteiro válido.", "Aposta inválida", interaction)], ephemeral: true });
        }

        const guildId = interaction.guildId;
        let round = rounds.get(guildId);
        if (round?.recoveryPending) {
            if (round.busy) {
                return interaction.reply({ content: "As apostas da rodada anterior ainda estão sendo recuperadas. Tente novamente.", ephemeral: true });
            }
            round.busy = true;
            try {
                await refundRound(round);
            } catch (error) {
                console.error("[Jackpot] Falha ao repetir devolução pendente:", error);
                return interaction.reply({
                    content: "Ainda não foi possível devolver as apostas da rodada anterior. Avise a equipe.",
                    ephemeral: true
                });
            } finally {
                round.busy = false;
            }
            rounds.delete(guildId);
            if (round.message) {
                await round.message.edit({
                    embeds: [ui.titled(ui.COLORS.warn, "clock", "Jackpot cancelado", "As apostas pendentes foram devolvidas.", round.interaction)],
                    components: []
                }).catch(error => console.error("[Jackpot] Falha ao atualizar rodada recuperada:", error));
            }
            round = null;
        }
        if (round && Date.now() >= round.endsAt) {
            finishRound(guildId, round).catch(error => console.error("[Jackpot] Falha ao encerrar rodada:", error));
            return interaction.reply({ content: "A rodada já está encerrando. Tente entrar no próximo jackpot.", ephemeral: true });
        }
        if (round?.busy) {
            return interaction.reply({ content: "O pote está sendo atualizado. Tente novamente em alguns segundos.", ephemeral: true });
        }
        if (round?.entries.has(interaction.user.id)) {
            return interaction.reply({ content: "Você já entrou nesta rodada do jackpot.", ephemeral: true });
        }
        if (round && round.total > Number.MAX_SAFE_INTEGER - bet) {
            return interaction.reply({ content: "O pote atingiu o limite seguro de moedas para esta rodada.", ephemeral: true });
        }

        const created = !round;
        if (!round) {
            round = {
                entries: new Map(),
                total: 0,
                roundId: randomBytes(12).toString("hex"),
                endsAt: 0,
                message: null,
                interaction,
                busy: false,
                closed: false,
                timer: null
            };
            rounds.set(guildId, round);
        }
        round.busy = true;

        let stakeCommitted = false;
        try {
            await interaction.deferReply({ ephemeral: true });
            const stake = await EconomyRepository.enterJackpot(
                guildId, round.roundId, interaction.user.id, bet
            );
            if (!stake.success) {
                if (created) rounds.delete(guildId);
                return interaction.editReply("Seu saldo não cobre essa aposta.");
            }

            stakeCommitted = true;
            round.entries.set(interaction.user.id, bet);
            round.total += bet;
            if (created) {
                round.endsAt = Date.now() + ROUND_MS;
                round.timer = setTimeout(() => {
                    finishRound(guildId, round).catch(error => console.error("[Jackpot] Falha ao encerrar rodada:", error));
                }, ROUND_MS);
                round.timer.unref?.();
                try {
                    round.message = await interaction.channel.send({ embeds: [summary(round)] });
                } catch (openError) {
                    clearTimeout(round.timer);
                    round.timer = null;
                    console.error("[Jackpot] Falha ao publicar nova rodada:", openError);
                    try {
                        const refund = await EconomyRepository.refundJackpotRound(
                            round.roundId, "Jackpot não abriu; aposta devolvida"
                        );
                        if (!refund.success) throw new Error("Não foi possível devolver a entrada do jackpot que não abriu.");
                    } catch (refundError) {
                        console.error("[Jackpot] Falha ao devolver entrada de rodada não publicada:", refundError);
                        retainForRefund(guildId, round);
                        return interaction.editReply(
                            "O jackpot não abriu e a devolução ainda não foi concluída. Avise a equipe; a entrada ficará pendente para recuperação."
                        );
                    }
                    rounds.delete(guildId);
                    return interaction.editReply("Não foi possível abrir o jackpot. Sua aposta foi devolvida.");
                }
            } else {
                await round.message.edit({ embeds: [summary(round)] }).catch(error => {
                    console.error("[Jackpot] Falha ao atualizar o anúncio:", error);
                });
            }
            return interaction.editReply(`Você entrou com ${ui.money(bet)}. Pote atual: ${ui.money(round.total)}.`);
        } catch (error) {
            if (created && !stakeCommitted) rounds.delete(guildId);
            console.error("[Jackpot] Falha ao registrar entrada:", error);
            if (!interaction.deferred && !interaction.replied) throw error;
            return interaction.editReply("Não foi possível registrar sua entrada. Confira seu saldo antes de tentar novamente.");
        } finally {
            round.busy = false;
        }
    },

    rounds
};
