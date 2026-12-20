const database = require("../database");
const { validateLanguagePair } = require("../../services/GroqTranslationService");

class GlobalTranslateRepository {
    static async list(guildId) {
        return database.all(
            `SELECT guild_id, channel_id, language_1, language_2, enabled
             FROM global_translate_channels
             WHERE guild_id = ?
             ORDER BY channel_id`,
            [guildId]
        );
    }

    static async get(guildId, channelId) {
        return database.get(
            `SELECT guild_id, channel_id, language_1, language_2, enabled
             FROM global_translate_channels
             WHERE guild_id = ? AND channel_id = ?`,
            [guildId, channelId]
        );
    }

    static async add({ guildId, channelId, language1, language2 }) {
        validateLanguagePair(language1, language2);
        return database.run(
            `INSERT INTO global_translate_channels
                (guild_id, channel_id, language_1, language_2, enabled)
             VALUES (?, ?, ?, ?, 1)
             ON CONFLICT(guild_id, channel_id) DO NOTHING`,
            [guildId, channelId, language1, language2]
        );
    }

    static async setLanguages(guildId, channelId, language1, language2) {
        validateLanguagePair(language1, language2);
        return database.run(
            `UPDATE global_translate_channels
             SET language_1 = ?, language_2 = ?
             WHERE guild_id = ? AND channel_id = ?`,
            [language1, language2, guildId, channelId]
        );
    }

    static async setEnabled(guildId, channelId, enabled) {
        return database.run(
            `UPDATE global_translate_channels
             SET enabled = ?
             WHERE guild_id = ? AND channel_id = ?`,
            [enabled ? 1 : 0, guildId, channelId]
        );
    }

    static async remove(guildId, channelId) {
        return database.run(
            `DELETE FROM global_translate_channels
             WHERE guild_id = ? AND channel_id = ?`,
            [guildId, channelId]
        );
    }
}

module.exports = GlobalTranslateRepository;
