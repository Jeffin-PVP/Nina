const database = require("../database");

class AnnouncementRepository {
    static async create({ guildId, channelId, createdBy, content, scheduledAt, recurrence }) {
        const now = Date.now();
        return database.get(
            `INSERT INTO scheduled_announcements
                (guild_id, channel_id, created_by, content, scheduled_at, recurrence, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             RETURNING *`,
            [guildId, channelId, createdBy, content, scheduledAt, recurrence, now, now]
        );
    }

    static async listPending(guildId, limit = 10) {
        return database.all(
            `SELECT * FROM scheduled_announcements
             WHERE guild_id = ? AND status IN ('scheduled', 'failed')
             ORDER BY scheduled_at ASC LIMIT ?`,
            [guildId, limit]
        );
    }

    static async cancel(guildId, id) {
        const result = await database.run(
            `UPDATE scheduled_announcements
             SET status = 'cancelled', updated_at = ?
             WHERE guild_id = ? AND id = ? AND status IN ('scheduled', 'failed')`,
            [Date.now(), guildId, id]
        );
        return result.changes > 0;
    }

    static async getDue(now, limit = 25) {
        return database.all(
            `SELECT id FROM scheduled_announcements
             WHERE status = 'scheduled' AND scheduled_at <= ?
             ORDER BY scheduled_at ASC LIMIT ?`,
            [now, limit]
        );
    }

    static async claim(id, now) {
        return database.get(
            `UPDATE scheduled_announcements
             SET status = 'sending', updated_at = ?
             WHERE id = ? AND status = 'scheduled' AND scheduled_at <= ?
             RETURNING *`,
            [now, id, now]
        );
    }

    static async recoverStaleSending(before) {
        await database.run(
            `UPDATE scheduled_announcements
             SET status = 'scheduled', updated_at = ?
             WHERE status = 'sending' AND updated_at <= ?`,
            [Date.now(), before]
        );
    }

    static async markSent(id, { messageId, nextScheduledAt, now }) {
        if (nextScheduledAt === null) {
            await database.run(
                `UPDATE scheduled_announcements
                 SET status = 'sent', message_id = ?, last_error = NULL, updated_at = ?
                 WHERE id = ? AND status = 'sending'`,
                [messageId, now, id]
            );
            return;
        }

        await database.run(
            `UPDATE scheduled_announcements
             SET status = 'scheduled', scheduled_at = ?, message_id = ?, attempts = 0,
                 last_error = NULL, updated_at = ?
             WHERE id = ? AND status = 'sending'`,
            [nextScheduledAt, messageId, now, id]
        );
    }

    static async markFailed(id, error, now) {
        await database.run(
            `UPDATE scheduled_announcements
             SET status = 'failed', last_error = ?, updated_at = ?
             WHERE id = ? AND status = 'sending'`,
            [String(error).slice(0, 500), now, id]
        );
    }

    static async retry(id, error, { scheduledAt, attempts, now }) {
        await database.run(
            `UPDATE scheduled_announcements
             SET status = 'scheduled', scheduled_at = ?, attempts = ?, last_error = ?, updated_at = ?
             WHERE id = ? AND status = 'sending'`,
            [scheduledAt, attempts, String(error).slice(0, 500), now, id]
        );
    }
}

module.exports = AnnouncementRepository;
