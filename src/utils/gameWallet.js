const EconomyRepository = require("../database/repositories/EconomyRepository");

async function refundFailedGameStart(userId, bet, game, cause) {
    try {
        const refund = await EconomyRepository.applyGameWalletDelta(
            userId, bet, `${game}_REFUND`, `${game}: a interface não abriu; aposta devolvida`
        );
        if (!refund.success) throw new Error("A aposta não pôde ser devolvida.");
    } catch (refundError) {
        console.error(`[${game}] Falha ao abrir partida e devolver aposta:`, cause, refundError);
        throw new AggregateError([cause, refundError], `Falha ao iniciar ${game} e devolver a aposta.`);
    }
    console.error(`[${game}] A interface não abriu; a aposta foi devolvida:`, cause);
}

async function settleGamePayout(userId, originalBet, payout, transactionType, description) {
    if (!Number.isSafeInteger(originalBet) || originalBet <= 0
        || !Number.isSafeInteger(payout) || payout < 0) {
        throw new TypeError("Liquidação de aposta inválida.");
    }
    if (payout === 0) return { success: true, payout: 0 };

    let credit;
    try {
        credit = await EconomyRepository.applyGameWalletDelta(
            userId, payout, transactionType, description
        );
    } catch (error) {
        console.error("[GameEconomy] Falha ao creditar prêmio; tentando devolver aposta:", error);
        try {
            const refund = await EconomyRepository.applyGameWalletDelta(
                userId, originalBet, `${transactionType}_REFUND`, "Pagamento falhou; aposta devolvida"
            );
            if (refund.success) {
                return { success: false, refunded: true, reason: "database", wallet: refund.wallet };
            }
        } catch (refundError) {
            throw new AggregateError([error, refundError], "Falha ao pagar e devolver a aposta.");
        }
        throw error;
    }
    if (credit.success) return { success: true, payout, wallet: credit.wallet };

    const refund = await EconomyRepository.applyGameWalletDelta(
        userId, originalBet, `${transactionType}_REFUND`, "Prêmio não coube no saldo; aposta devolvida"
    );
    if (!refund.success) {
        throw new Error("O prêmio excedeu o limite de saldo e a aposta não pôde ser devolvida.");
    }
    return { success: false, refunded: true, wallet: refund.wallet };
}

module.exports = { refundFailedGameStart, settleGamePayout };
