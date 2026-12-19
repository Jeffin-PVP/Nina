const test = require("node:test");
const assert = require("node:assert/strict");

const TicketRepository = require("../src/database/repositories/TicketRepository");

test("avaliação da DM continua disponível após excluir o canal do ticket", async () => {
    const threadId = `ticket-rating-${Date.now()}-${Math.random()}`;
    const guildId = `guild-${Date.now()}-${Math.random()}`;
    const userId = `user-${Date.now()}-${Math.random()}`;

    try {
        await TicketRepository.createTicket({
            guildId,
            number: 1,
            threadId,
            parentChannelId: "parent",
            userId
        });
        await TicketRepository.markDeleted(threadId, "staff");

        const ticket = await TicketRepository.getByThread(threadId);
        assert.equal(ticket.status, "deleted");
        assert.equal(ticket.user_id, userId);

        await TicketRepository.setRating(threadId, 5);
        assert.equal((await TicketRepository.getByThread(threadId)).rating, 5);
    } finally {
        await TicketRepository.remove(threadId);
    }
});
