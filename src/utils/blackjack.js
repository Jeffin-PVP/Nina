const SUITS = ["♠️", "♥️", "♦️", "♣️"];
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

function createDeck() {
    const deck = SUITS.flatMap(suit => RANKS.map(rank => ({ rank, suit })));
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
}

function handValue(hand) {
    let total = 0;
    let aces = 0;
    for (const card of hand) {
        if (card.rank === "A") {
            total += 11;
            aces++;
        } else {
            total += ["J", "Q", "K"].includes(card.rank) ? 10 : Number(card.rank);
        }
    }
    while (total > 21 && aces > 0) {
        total -= 10;
        aces--;
    }
    return total;
}

module.exports = { createDeck, handValue };
