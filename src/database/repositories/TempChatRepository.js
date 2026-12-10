const database = require("../database");

const DEFAULTS = {
    enabled: 0,
    category_id: null,
    panel_channel_id: null,
    name_template: "💬 {user}",
    default_limit: 0,
    max_limit: 50,
    max_rooms_per_user: 1,
    max_rooms_per_guild: 50,
    min_duration: 5,
    max_duration: 1440,
    default_duration: 60,
    empty_grace_minutes: 5,
    admin_manage: 1,
    manager_role_id: null,
    prohibited_user_ids: "[]",
    prohibited_role_ids: "[]",
    owner_rename: 1,
    owner_lock: 1,
    owner_limit: 1,
    owner_invite: 1,
    owner_transfer: 1,
    owner_delete: 1
};

class TempChatRepository {
    static async get(guildId) {
        let row = await database.get(
            "SELECT * FROM temp_chat_settings WHERE guild_id = ?",
            [guildId]
        );
        if (!row) {
            await database.run(
                "INSERT OR IGNORE INTO temp_chat_settings (guild_id) VALUES (?)",
                [guildId]
            );
            row = await database.get(
                "SELECT * FROM temp_chat_settings WHERE guild_id = ?",
                [guildId]
            );
        }
        return { ...DEFAULTS, ...row };
    }

    static async set(guildId, values) {
        await this.get(guildId);
        const keys = Object.keys(values);
        if (!keys.length) return;
        const fields = keys.map(key => `${key} = ?`).join(", ");
        await database.run(
            `UPDATE temp_chat_settings SET ${fields} WHERE guild_id = ?`,
            [...keys.map(key => values[key]), guildId]
        );
    }

    static async addRoom(guildId, channelId, ownerId, expiresAt) {
        await database.run(
            `INSERT OR REPLACE INTO temp_chat_rooms
             (guild_id, channel_id, owner_id, expires_at)
             VALUES (?, ?, ?, ?)`,
            [guildId, channelId, ownerId, expiresAt]
        );
    }

    static async getRoom(channelId) {
        return database.get(
            "SELECT * FROM temp_chat_rooms WHERE channel_id = ?",
            [channelId]
        );
    }

    static async getRooms(guildId) {
        return database.all(
            "SELECT * FROM temp_chat_rooms WHERE guild_id = ?",
            [guildId]
        );
    }

    static async getRoomsByOwner(guildId, ownerId) {
        return database.all(
            "SELECT * FROM temp_chat_rooms WHERE guild_id = ? AND owner_id = ?",
            [guildId, ownerId]
        );
    }

    static async setRoom(channelId, values) {
        const keys = Object.keys(values);
        if (!keys.length) return;
        const fields = keys.map(key => `${key} = ?`).join(", ");
        await database.run(
            `UPDATE temp_chat_rooms SET ${fields} WHERE channel_id = ?`,
            [...keys.map(key => values[key]), channelId]
        );
    }

    static async removeRoom(channelId) {
        await database.run("DELETE FROM temp_chat_rooms WHERE channel_id = ?", [channelId]);
        await database.run("DELETE FROM temp_chat_bans WHERE channel_id = ?", [channelId]);
    }

    static async removeAllRooms(guildId) {
        await database.run("DELETE FROM temp_chat_rooms WHERE guild_id = ?", [guildId]);
        await database.run("DELETE FROM temp_chat_bans WHERE guild_id = ?", [guildId]);
    }

    static async banUser(channelId, guildId, userId) {
        await database.run(
            "INSERT OR IGNORE INTO temp_chat_bans (guild_id, channel_id, user_id) VALUES (?, ?, ?)",
            [guildId, channelId, userId]
        );
    }

    static async unbanUser(channelId, userId) {
        await database.run(
            "DELETE FROM temp_chat_bans WHERE channel_id = ? AND user_id = ?",
            [channelId, userId]
        );
    }

    static async isBanned(channelId, userId) {
        return !!await database.get(
            "SELECT 1 FROM temp_chat_bans WHERE channel_id = ? AND user_id = ?",
            [channelId, userId]
        );
    }

    static async getBans(channelId) {
        return database.all(
            "SELECT user_id FROM temp_chat_bans WHERE channel_id = ?",
            [channelId]
        );
    }
}

module.exports = TempChatRepository;
