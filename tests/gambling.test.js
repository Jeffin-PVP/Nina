const test = require("node:test");
const assert = require("node:assert/strict");
const {
    MIN_BET,
    MAX_BET,
    isValidBet,
    minesMultiplier,
    crashPoint,
    crashMultiplier,
    pickWeighted,
    battleOutcome,
    rouletteColor,
    roulettePayout
} = require("../src/utils/gambling");

test("gambling bet validation enforces whole-number bounds", () => {
    assert.equal(isValidBet(MIN_BET), true);
    assert.equal(isValidBet(MAX_BET), true);
    assert.equal(isValidBet(MIN_BET - 1), false);
    assert.equal(isValidBet(100.5), false);
    assert.equal(isValidBet(MAX_BET + 1), false);
});

test("Mines payout multiplier follows the chance of safe picks", () => {
    assert.equal(minesMultiplier(16, 4, 0), 1);
    assert.ok(minesMultiplier(16, 4, 2) > minesMultiplier(16, 4, 1));
    assert.throws(() => minesMultiplier(16, 16, 1), RangeError);
});

test("Crash uses a reproducible capped crash point and increasing curve", () => {
    assert.equal(crashPoint(() => 0), 1);
    assert.equal(crashPoint(() => 0.5), 1.94);
    assert.equal(crashPoint(() => 0.99999), 1000);
    assert.equal(crashMultiplier(0), 1);
    assert.equal(crashMultiplier(1000), 1.08);
    assert.throws(() => crashPoint(() => 1), RangeError);
});

test("Jackpot chooses entries by stake weight", () => {
    const entries = [{ userId: "small", weight: 1 }, { userId: "large", weight: 9 }];
    assert.equal(pickWeighted(entries, () => 0).userId, "small");
    assert.equal(pickWeighted(entries, () => 0.99).userId, "large");
});

test("Rock-paper-scissors resolves ties and all winning choices", () => {
    assert.equal(battleOutcome("pedra", "pedra"), "draw");
    assert.equal(battleOutcome("pedra", "tesoura"), "first");
    assert.equal(battleOutcome("papel", "pedra"), "first");
    assert.equal(battleOutcome("tesoura", "papel"), "first");
    assert.equal(battleOutcome("tesoura", "pedra"), "second");
    assert.throws(() => battleOutcome("lagarto", "pedra"), RangeError);
});

test("roulette pays correctly and zero loses color/parity bets", () => {
    assert.equal(rouletteColor(0), "verde");
    assert.equal(rouletteColor(1), "vermelho");
    assert.equal(rouletteColor(2), "preto");
    assert.equal(roulettePayout(100, "vermelho", null, 1), 200);
    assert.equal(roulettePayout(100, "numero", 17, 17), 3600);
    assert.equal(roulettePayout(100, "par", null, 0), 0);
    assert.equal(roulettePayout(100, "preto", null, 0), 0);
    assert.throws(() => roulettePayout(100, "numero", null, 17), RangeError);
});
