const database = require("../database");

const JSON_FIELDS = new Set([
    "role_ids_json",
    "channel_ids_json",
    "user_ids_json",
    "schedule_days_json"
]);

class MessageTriggerRepository {
    static async list(guildId) {
        return database.all(
            `SELECT * FROM message_triggers WHERE guild_id = ? ORDER BY id DESC`,
            [guildId]
        );
    }

    static async listEnabled(guildId) {
        return database.all(
            `SELECT * FROM message_triggers WHERE guild_id = ? AND enabled = 1 ORDER BY id ASC`,
            [guildId]
        );
    }

    static async getById(guildId, triggerId) {
        return database.get(
            `SELECT * FROM message_triggers WHERE guild_id = ? AND id = ?`,
            [guildId, triggerId]
        );
    }

    static async getByName(guildId, name) {
        return database.get(
            `SELECT * FROM message_triggers WHERE guild_id = ? AND name = ? COLLATE NOCASE`,
            [guildId, name]
        );
    }

    static async create(values) {
        const result = await database.run(
            `INSERT INTO message_triggers (
                guild_id, name, enabled, match_mode, match_text, role_ids_json,
                channel_ids_json, user_ids_json, count_threshold, window_seconds,
                schedule_days_json, schedule_start, schedule_end, timezone, action,
                action_value, created_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                values.guild_id,
                values.name,
                values.enabled ?? 1,
                values.match_mode,
                values.match_text,
                JSON.stringify(values.role_ids || []),
                JSON.stringify(values.channel_ids || []),
                JSON.stringify(values.user_ids || []),
                values.count_threshold,
                values.window_seconds,
                JSON.stringify(values.schedule_days || []),
                values.schedule_start || null,
                values.schedule_end || null,
                values.timezone,
                values.action,
                values.action_value || "",
                values.created_by || null
            ]
        );
        return this.getById(values.guild_id, result.insertId);
    }

    static async update(guildId, triggerId, values) {
        const allowed = new Set([
            "name", "enabled", "match_mode", "match_text", "role_ids_json",
            "channel_ids_json", "user_ids_json", "count_threshold",
            "window_seconds", "schedule_days_json", "schedule_start",
            "schedule_end", "timezone", "action", "action_value"
        ]);
        const entries = Object.entries(values)
            .filter(([key]) => allowed.has(key))
            .map(([key, value]) => [key, JSON_FIELDS.has(key) && Array.isArray(value) ? JSON.stringify(value) : value]);
        if (!entries.length) return this.getById(guildId, triggerId);

        await database.run(
            `UPDATE message_triggers
             SET ${entries.map(([key]) => `${key} = ?`).join(", ")},
                 updated_at = CURRENT_TIMESTAMP
             WHERE guild_id = ? AND id = ?`,
            [...entries.map(([, value]) => value), guildId, triggerId]
        );
        return this.getById(guildId, triggerId);
    }

    static async delete(guildId, triggerId) {
        await database.run(
            `DELETE FROM message_trigger_events WHERE guild_id = ? AND trigger_id = ?`,
            [guildId, triggerId]
        );
        await database.run(
            `DELETE FROM message_trigger_state WHERE guild_id = ? AND trigger_id = ?`,
            [guildId, triggerId]
        );
        return database.run(
            `DELETE FROM message_triggers WHERE guild_id = ? AND id = ?`,
            [guildId, triggerId]
        );
    }

    static async recordMatch({ guildId, triggerId, userId, messageId, matchedAt, windowSeconds, countThreshold }) {
        await database.run(
            `INSERT OR IGNORE INTO message_trigger_events
                (guild_id, trigger_id, user_id, message_id, matched_at)
             VALUES (?, ?, ?, ?, ?)`,
            [guildId, triggerId, userId, messageId, matchedAt]
        );
        await database.run(
            `DELETE FROM message_trigger_events
             WHERE guild_id = ? AND trigger_id = ? AND user_id = ? AND matched_at < ?`,
            [guildId, triggerId, userId, matchedAt - windowSeconds * 1000]
        );
        await database.run(
            `DELETE FROM message_trigger_events
             WHERE guild_id = ? AND trigger_id = ? AND user_id = ?
               AND message_id NOT IN (
                   SELECT message_id FROM message_trigger_events
                   WHERE guild_id = ? AND trigger_id = ? AND user_id = ?
                   ORDER BY matched_at DESC, message_id DESC LIMIT ?
               )`,
            [guildId, triggerId, userId, guildId, triggerId, userId, countThreshold]
        );
        const row = await database.get(
            `SELECT COUNT(*) AS count
             FROM message_trigger_events
             WHERE guild_id = ? AND trigger_id = ? AND user_id = ?
               AND matched_at >= ? AND matched_at <= ?`,
            [guildId, triggerId, userId, matchedAt - windowSeconds * 1000, matchedAt]
        );
        return row.count;
    }

    static async claimWindow({ guildId, triggerId, userId, firedAt, windowSeconds }) {
        const result = await database.run(
            `INSERT INTO message_trigger_state (guild_id, trigger_id, user_id, last_fired_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(guild_id, trigger_id, user_id) DO UPDATE
                 SET last_fired_at = excluded.last_fired_at
                 WHERE message_trigger_state.last_fired_at <= excluded.last_fired_at - ?`,
            [guildId, triggerId, userId, firedAt, windowSeconds * 1000]
        );
        return result.changes === 1;
    }

    static async cleanup(before) {
        await database.run(
            `DELETE FROM message_trigger_events WHERE matched_at < ?`,
            [before]
        );
        await database.run(
            `DELETE FROM message_trigger_state WHERE last_fired_at < ?`,
            [before]
        );
    }
}

module.exports = MessageTriggerRepository;
