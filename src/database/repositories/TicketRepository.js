const database = require("../database");
const { validateLanguagePair, normalizeLanguageCode } = require("../../services/GroqTranslationService");

class TicketRepository {

    /*
    =========================
        CONFIGURAÇÃO
    =========================
    */

    static async getConfig(guildId) {

        let config = await database.get(

            `
            SELECT *
            FROM ticket_config
            WHERE guild_id = ?
            `,

            [guildId]

        );

        if (!config) {

            await database.run(

                `
                INSERT OR IGNORE INTO ticket_config (guild_id)
                VALUES (?)
                `,

                [guildId]

            );

            config = await database.get(

                `
                SELECT *
                FROM ticket_config
                WHERE guild_id = ?
                `,

                [guildId]

            );

        }

        return config;

    }

    static async setConfig(guildId, values) {

        await this.getConfig(guildId);

        const keys = Object.keys(values);

        if (!keys.length) return;

        const fields = keys
            .map(key => `${key} = ?`)
            .join(", ");

        const params = [
            ...keys.map(key => values[key]),
            guildId
        ];

        await database.run(

            `
            UPDATE ticket_config
            SET ${fields}
            WHERE guild_id = ?
            `,

            params

        );

    }

    static normalizeMode(mode) {
        return mode === "channel" ? "channel" : "thread";
    }

    // Tópico exige o canal pai; canal exige uma categoria (ou, como alternativa, o canal pai para herdar a categoria).
    static isConfigured(config) {
        if (!config || !config.enabled) return false;
        return this.normalizeMode(config.mode) === "channel"
            ? !!(config.category_id || config.parent_channel_id)
            : !!config.parent_channel_id;
    }

    static async isEnabled(guildId) {

        const config = await this.getConfig(guildId);

        return this.isConfigured(config);

    }

    /*
    =========================
        NUMERAÇÃO
    =========================
    */

    // Atômico: dois tickets abertos ao mesmo tempo nunca recebem o mesmo número.
    static async nextNumber(guildId) {

        await this.getConfig(guildId);

        const row = await database.get(
            `
            UPDATE ticket_config
            SET next_number = next_number + 1
            WHERE guild_id = ?
            RETURNING next_number - 1 AS number
            `,
            [guildId]
        );

        return row?.number || 1;

    }

    /*
    =========================
        CRIAR TICKET
    =========================
    */

    static async createTicket({
        guildId,
        number,
        threadId,
        parentChannelId,
        userId,
        reason = null
    }) {

        await database.run(

            `
            INSERT INTO tickets (
                guild_id,
                number,
                thread_id,
                parent_channel_id,
                user_id,
                reason
            )
            VALUES (?, ?, ?, ?, ?, ?)
            `,

            [guildId, number, threadId, parentChannelId, userId, reason]

        );

        return this.getByThread(threadId);

    }

    /*
    =========================
        CONSULTAS
    =========================
    */

    static async getByThread(threadId) {

        return database.get(

            `
            SELECT *
            FROM tickets
            WHERE thread_id = ?
            `,

            [threadId]

        );

    }

    static async getOpenByUser(guildId, userId) {

        return database.get(

            `
            SELECT *
            FROM tickets
            WHERE guild_id = ?
              AND user_id = ?
              AND status = 'open'
            `,

            [guildId, userId]

        );

    }

    static async listOpen(guildId) {

        return database.all(

            `
            SELECT *
            FROM tickets
            WHERE guild_id = ?
              AND status = 'open'
            ORDER BY number ASC
            `,

            [guildId]

        );

    }

    /*
    =========================
        AÇÕES
    =========================
    */

    static async claim(threadId, moderatorId) {

        await database.run(

            `
            UPDATE tickets
            SET claimed_by = ?
            WHERE thread_id = ?
            `,

            [moderatorId, threadId]

        );

    }

    static async close(threadId, closedBy) {

        await database.run(

            `
            UPDATE tickets
            SET status = 'closed',
                closed_at = CURRENT_TIMESTAMP,
                closed_by = ?
            WHERE thread_id = ?
            `,

            [closedBy, threadId]

        );

    }

    static async reopen(threadId) {

        await database.run(

            `
            UPDATE tickets
            SET status = 'open',
                closed_at = NULL,
                closed_by = NULL
            WHERE thread_id = ?
            `,

            [threadId]

        );

    }

    static async setRating(threadId, rating) {

        await database.run(

            `
            UPDATE tickets
            SET rating = ?
            WHERE thread_id = ?
            `,

            [rating, threadId]

        );

    }

    static async markDeleted(threadId, deletedBy) {

        await database.run(

            `
            UPDATE tickets
            SET status = 'deleted',
                closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP),
                closed_by = COALESCE(closed_by, ?)
            WHERE thread_id = ?
            `,

            [deletedBy, threadId]

        );

    }

    static async setAiActive(threadId, active) {

        await database.run(
            `UPDATE tickets SET ai_active = ? WHERE thread_id = ?`,
            [active ? 1 : 0, threadId]
        );

    }

    static async setTranslationLanguages(threadId, language1, language2) {
        validateLanguagePair(language1, language2);
        await database.run(
            `UPDATE tickets
             SET ticket_translate_enabled = 1,
                 ticket_translate_language_1 = ?,
                 ticket_translate_language_2 = ?
             WHERE thread_id = ?`,
            [normalizeLanguageCode(language1), normalizeLanguageCode(language2), threadId]
        );
    }

    static async disableTranslation(threadId) {
        await database.run(
            `UPDATE tickets SET ticket_translate_enabled = 0 WHERE thread_id = ?`,
            [threadId]
        );
    }

    static async bumpAiReplies(threadId) {

        await database.run(
            `UPDATE tickets SET ai_replies = ai_replies + 1 WHERE thread_id = ?`,
            [threadId]
        );

    }

    static async remove(threadId) {

        await database.run(

            `
            DELETE FROM tickets
            WHERE thread_id = ?
            `,

            [threadId]

        );

    }

}

module.exports = TicketRepository;
