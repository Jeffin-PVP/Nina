const test = require("node:test");
const assert = require("node:assert/strict");
const { createDeck, handValue } = require("../src/utils/blackjack");

test("blackjack scores aces as 11 when possible and 1 when required", () => {
    assert.equal(handValue([{ rank: "A" }, { rank: "9" }]), 20);
    assert.equal(handValue([{ rank: "A" }, { rank: "A" }, { rank: "9" }]), 21);
    assert.equal(handValue([{ rank: "A" }, { rank: "9" }, { rank: "5" }]), 15);
});

test("blackjack deck contains 52 distinct cards", () => {
    const deck = createDeck();
    assert.equal(deck.length, 52);
    assert.equal(new Set(deck.map(card => `${card.rank}${card.suit}`)).size, 52);
});
