const MIN_BET = 100;
const MAX_BET = 1_000_000_000;
const HOUSE_EDGE = 0.97;
const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

function isValidBet(amount) {
    return Number.isSafeInteger(amount) && amount >= MIN_BET && amount <= MAX_BET;
}

function minesMultiplier(totalTiles, bombCount, safePicks) {
    if (!Number.isInteger(totalTiles) || !Number.isInteger(bombCount)
        || !Number.isInteger(safePicks) || bombCount < 1
        || bombCount >= totalTiles || safePicks < 0
        || safePicks > totalTiles - bombCount) {
        throw new RangeError("Configuração de Mines inválida.");
    }
    if (safePicks === 0) return 1;

    let probability = 1;
    for (let pick = 0; pick < safePicks; pick++) {
        probability *= (totalTiles - bombCount - pick) / (totalTiles - pick);
    }
    return HOUSE_EDGE / probability;
}

function crashPoint(random = Math.random) {
    const roll = random();
    if (!Number.isFinite(roll) || roll < 0 || roll >= 1) {
        throw new RangeError("O sorteio precisa estar entre 0 e 1.");
    }
    return Math.min(1000, Math.max(1, Math.floor((HOUSE_EDGE / (1 - roll)) * 100) / 100));
}

function crashMultiplier(elapsedMs) {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
        throw new RangeError("Tempo de partida inválido.");
    }
    return Math.floor(Math.pow(1.08, elapsedMs / 1000) * 100) / 100;
}

function pickWeighted(entries, random = Math.random) {
    const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
    if (!entries.length || !Number.isSafeInteger(total) || total <= 0) {
        throw new RangeError("Não há apostas válidas no pote.");
    }
    let ticket = random() * total;
    for (const entry of entries) {
        ticket -= entry.weight;
        if (ticket < 0) return entry;
    }
    return entries[entries.length - 1];
}

function battleOutcome(first, second) {
    if (!["pedra", "papel", "tesoura"].includes(first)
        || !["pedra", "papel", "tesoura"].includes(second)) {
        throw new RangeError("Jogada de batalha inválida.");
    }
    if (first === second) return "draw";
    if ((first === "pedra" && second === "tesoura")
        || (first === "papel" && second === "pedra")
        || (first === "tesoura" && second === "papel")) return "first";
    return "second";
}

function rouletteColor(number) {
    if (!Number.isInteger(number) || number < 0 || number > 36) {
        throw new RangeError("Número de roleta inválido.");
    }
    return number === 0 ? "verde" : RED_NUMBERS.has(number) ? "vermelho" : "preto";
}

function roulettePayout(bet, choice, selectedNumber, result) {
    if (!isValidBet(bet)) throw new RangeError("Aposta de roleta inválida.");
    if (!["numero", "vermelho", "preto", "par", "impar"].includes(choice)
        || (choice === "numero" && (!Number.isInteger(selectedNumber) || selectedNumber < 0 || selectedNumber > 36))) {
        throw new RangeError("Palpite de roleta inválido.");
    }
    const color = rouletteColor(result);
    const won = choice === "numero" ? selectedNumber === result
        : choice === "vermelho" || choice === "preto" ? choice === color
            : choice === "par" ? result !== 0 && result % 2 === 0
                : choice === "impar" && result !== 0 && result % 2 === 1;
    if (!won) return 0;
    return bet * (choice === "numero" ? 36 : 2);
}

module.exports = {
    MIN_BET,
    MAX_BET,
    HOUSE_EDGE,
    isValidBet,
    minesMultiplier,
    crashPoint,
    crashMultiplier,
    pickWeighted,
    battleOutcome,
    rouletteColor,
    roulettePayout
};
