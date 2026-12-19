const test = require("node:test");
const assert = require("node:assert/strict");
const { ChannelType } = require("discord.js");

const AnnouncementManager = require("../src/managers/AnnouncementManager");
const AnnouncementRepository = require("../src/database/repositories/AnnouncementRepository");
const database = require("../src/database/database");

test("prazo do anúncio converte minutos, horas e dias em horário de envio", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    assert.equal(AnnouncementManager.calculateScheduledAt(30, "minutes", now), now + 30 * 60_000);
    assert.equal(AnnouncementManager.calculateScheduledAt(2, "hours", now), now + 2 * 60 * 60_000);
    assert.equal(AnnouncementManager.calculateScheduledAt(3, "days", now), now + 3 * 24 * 60 * 60_000);
    assert.throws(() => AnnouncementManager.calculateScheduledAt(0, "hours", now), /prazo válido/);
    assert.throws(() => AnnouncementManager.calculateScheduledAt(367, "days", now), /366 dias/);
    assert.throws(() => AnnouncementManager.calculateScheduledAt(1, "weeks", now), /prazo válido/);
});

test("recorrência avança ao próximo horário futuro sem enviar ocorrências atrasadas em sequência", () => {
    const daily = 24 * 60 * 60 * 1000;
    const scheduledAt = 1_000;
    const now = scheduledAt + daily * 3 + 10;

    assert.equal(AnnouncementManager.nextScheduledAt(scheduledAt, "once", now), null);
    assert.equal(AnnouncementManager.nextScheduledAt(scheduledAt, "daily", now), scheduledAt + daily * 4);
    assert.equal(AnnouncementManager.nextScheduledAt(scheduledAt, "weekly", now), scheduledAt + daily * 7);
});

test("agendador envia uma mensagem sem notificar menções e persiste recorrência", async () => {
    const guildId = `announcement-test-${Date.now()}-${Math.random()}`;
    const channelId = `channel-${Date.now()}-${Math.random()}`;
    const channel = {
        id: channelId,
        type: ChannelType.GuildText,
        sent: [],
        permissionsFor: () => ({ has: () => true }),
        async send(payload) {
            this.sent.push(payload);
            return { id: "message-123" };
        }
    };
    const guild = {
        id: guildId,
        members: { me: {} },
        channels: { async fetch(id) { return id === channelId ? channel : null; } }
    };
    const client = { guilds: { cache: { get(id) { return id === guildId ? guild : null; } } } };
    let announcementId;

    try {
        const row = await AnnouncementRepository.create({
            guildId,
            channelId,
            createdBy: "admin",
            content: "@everyone aviso",
            scheduledAt: Date.now() - 1_000,
            recurrence: "daily"
        });
        announcementId = row.id;

        await AnnouncementManager.tick(client);

        const saved = await database.get("SELECT * FROM scheduled_announcements WHERE id = ?", [announcementId]);
        assert.equal(channel.sent.length, 1);
        assert.deepEqual(channel.sent[0].allowedMentions, { parse: [] });
        assert.equal(saved.status, "scheduled");
        assert.equal(saved.message_id, "message-123");
        assert.ok(saved.scheduled_at > Date.now());
    } finally {
        if (announcementId) {
            await database.run("DELETE FROM scheduled_announcements WHERE id = ?", [announcementId]);
        }
    }
});
