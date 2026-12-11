const database = require("../database");

class AiRepository {
    static async getGuildConfig(guildId) {
        let config = await database.get(
            `SELECT * FROM ai_guild_config WHERE guild_id = ?`,
            [guildId]
        );

        if (!config) {
            await database.run(
                `INSERT OR IGNORE INTO ai_guild_config (guild_id, enabled, limit_per_user, limit_per_server)
                 VALUES (?, 1, 15, 200)`,
                [guildId]
            );
            config = await database.get(
                `SELECT * FROM ai_guild_config WHERE guild_id = ?`,
                [guildId]
            );
        }

        return config || { guild_id: guildId, enabled: 1, limit_per_user: 15, limit_per_server: 200 };
    }

    static async setGuildConfig(guildId, values) {
        await this.getGuildConfig(guildId);
        const keys = Object.keys(values);
        if (!keys.length) return;

        await database.run(
            `UPDATE ai_guild_config SET ${keys.map(key => `${key} = ?`).join(", ")} WHERE guild_id = ?`,
            [...keys.map(key => values[key]), guildId]
        );
    }

    static async upsertFaq(guildId, question, answer, createdBy) {
        const normalized = String(question).trim();
        if (!normalized || !answer?.trim()) return null;

        const existing = await database.get(
            `SELECT * FROM ai_faq WHERE guild_id = ? AND LOWER(question) = LOWER(?) LIMIT 1`,
            [guildId, normalized]
        );

        if (existing) {
            await database.run(
                `UPDATE ai_faq SET answer = ?, created_by = ? WHERE id = ?`,
                [String(answer).trim(), createdBy, existing.id]
            );
            return existing.id;
        }

        const result = await database.run(
            `INSERT INTO ai_faq (guild_id, question, answer, created_by) VALUES (?, ?, ?, ?)`,
            [guildId, normalized, String(answer).trim(), createdBy]
        );
        return result.insertId;
    }

    static async countFaq(guildId) {
        const row = await database.get(`SELECT COUNT(*) AS total FROM ai_faq WHERE guild_id = ?`, [guildId]);
        return Number(row?.total || 0);
    }

    static async faqExists(guildId, question) {
        const row = await database.get(
            `SELECT 1 AS ok FROM ai_faq WHERE guild_id = ? AND LOWER(question) = LOWER(?) LIMIT 1`,
            [guildId, String(question).trim()]
        );
        return Boolean(row);
    }

    static async listFaq(guildId) {
        return database.all(
            `SELECT * FROM ai_faq WHERE guild_id = ? ORDER BY created_at DESC LIMIT 200`,
            [guildId]
        );
    }

    static async deleteFaq(guildId, id) {
        await database.run(
            `DELETE FROM ai_faq WHERE guild_id = ? AND id = ?`,
            [guildId, id]
        );
    }

    static async findMatchingFaq(guildId, rawQuestion) {
        const question = String(rawQuestion || "").trim().toLowerCase();
        if (!question) return null;

        const rows = await database.all(
            `SELECT * FROM ai_faq WHERE guild_id = ? ORDER BY id DESC LIMIT 200`,
            [guildId]
        );

        for (const row of rows) {
            const faqText = String(row.question || "").toLowerCase();
            const answer = String(row.answer || "");
            if (!faqText || !answer) continue;

            const direct = faqText.includes(question) || question.includes(faqText);
            const faqWords = faqText.split(/\s+/).filter(Boolean);
            const questionWords = question.split(/\s+/).filter(Boolean);
            const overlap = faqWords.filter(word => questionWords.includes(word)).length;
            const ratio = overlap / Math.max(1, faqWords.length);

            if (direct || ratio >= 0.6) {
                return row;
            }
        }

        return null;
    }

    static async getDailyUsage(guildId, userId, date = new Date().toISOString().slice(0, 10)) {
        const row = await database.get(
            `SELECT count FROM ai_usage WHERE guild_id = ? AND user_id = ? AND date = ?`,
            [guildId, userId, date]
        );
        return row?.count || 0;
    }

    static async getUserDailyLimit(userId) {
        const row = await database.get(
            `SELECT daily_limit FROM ai_user_daily_limits WHERE user_id = ?`,
            [userId]
        );
        return row ? { configured: true, limit: row.daily_limit === null ? null : Number(row.daily_limit) } : { configured: false, limit: null };
    }

    static async setUserDailyLimit(userId, limit) {
        await database.run(
            `INSERT INTO ai_user_daily_limits (user_id, daily_limit) VALUES (?, ?)
             ON CONFLICT(user_id) DO UPDATE SET daily_limit = excluded.daily_limit`,
            [userId, limit]
        );
    }

    static async removeUserDailyLimit(userId) {
        await database.run(`DELETE FROM ai_user_daily_limits WHERE user_id = ?`, [userId]);
    }

    static async getGlobalDailyUsage(userId, date = new Date().toISOString().slice(0, 10)) {
        const row = await database.get(
            `SELECT count FROM ai_user_daily_usage WHERE user_id = ? AND date = ?`,
            [userId, date]
        );
        return Number(row?.count || 0);
    }

    static async listGlobalDailyUsers({ date = new Date().toISOString().slice(0, 10), limit = 100, offset = 0 } = {}) {
        return database.all(
            `SELECT users.user_id,
                    CASE WHEN limits.user_id IS NULL THEN 0 ELSE 1 END AS configured,
                    limits.daily_limit,
                    COALESCE(usage.count, 0) AS used
             FROM (
                 SELECT user_id FROM ai_user_daily_limits
                 UNION
                 SELECT user_id FROM ai_user_daily_usage WHERE date = ?
             ) AS users
             LEFT JOIN ai_user_daily_limits AS limits ON limits.user_id = users.user_id
             LEFT JOIN ai_user_daily_usage AS usage ON usage.user_id = users.user_id AND usage.date = ?
             ORDER BY configured DESC, used DESC, users.user_id ASC
             LIMIT ? OFFSET ?`,
            [date, date, Math.min(Math.max(Number(limit) || 100, 1), 101), Math.max(Number(offset) || 0, 0)]
        );
    }

    static async consumeGlobalDailyUsage(userId, limit = null, date = new Date().toISOString().slice(0, 10)) {
        const db = database.db;
        db.exec("BEGIN IMMEDIATE");
        try {
            const row = db.prepare(
                `SELECT count FROM ai_user_daily_usage WHERE user_id = ? AND date = ?`
            ).get(userId, date);
            const current = Number(row?.count || 0);

            if (limit !== null && current >= limit) {
                db.exec("COMMIT");
                return { allowed: false, reason: "user", current, limit, limitUser: limit };
            }

            db.prepare(
                `INSERT INTO ai_user_daily_usage (user_id, date, count) VALUES (?, ?, 1)
                 ON CONFLICT(user_id, date) DO UPDATE SET count = count + 1`
            ).run(userId, date);
            db.exec("COMMIT");
            return { allowed: true, current: current + 1, limit, limitUser: limit };
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            throw error;
        }
    }

    static async consumeUsageWithGlobalLimit(guildId, userId, limitUser, limitServer, date = new Date().toISOString().slice(0, 10)) {
        const db = database.db;
        db.exec("BEGIN IMMEDIATE");
        try {
            const globalRow = db.prepare(
                `SELECT count FROM ai_user_daily_usage WHERE user_id = ? AND date = ?`
            ).get(userId, date);
            const currentGlobal = Number(globalRow?.count || 0);
            const current = Number(db.prepare(
                `SELECT count FROM ai_usage WHERE guild_id = ? AND user_id = ? AND date = ?`
            ).get(guildId, userId, date)?.count || 0);
            const totalServer = Number(db.prepare(
                `SELECT SUM(count) AS total FROM ai_usage WHERE guild_id = ? AND date = ?`
            ).get(guildId, date)?.total || 0);

            if (limitUser !== null && currentGlobal >= limitUser) {
                db.exec("COMMIT");
                return { allowed: false, reason: "user", current: currentGlobal, totalServer, limitUser, limitServer };
            }

            if (totalServer >= limitServer) {
                db.exec("COMMIT");
                return { allowed: false, reason: "server", current: currentGlobal, totalServer, limitUser, limitServer };
            }

            db.prepare(
                `INSERT INTO ai_usage (guild_id, user_id, date, count) VALUES (?, ?, ?, 1)
                 ON CONFLICT(guild_id, user_id, date) DO UPDATE SET count = count + 1`
            ).run(guildId, userId, date);
            db.prepare(
                `INSERT INTO ai_user_daily_usage (user_id, date, count) VALUES (?, ?, 1)
                 ON CONFLICT(user_id, date) DO UPDATE SET count = count + 1`
            ).run(userId, date);
            db.exec("COMMIT");
            return {
                allowed: true,
                current: currentGlobal + 1,
                totalServer: totalServer + 1,
                limitUser,
                limitServer
            };
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            throw error;
        }
    }

    static async consumeUsage(guildId, userId, maxUser = 15, maxServer = 200, date = new Date().toISOString().slice(0, 10)) {
        const current = await this.getDailyUsage(guildId, userId, date);
        const guildCount = await database.get(
            `SELECT SUM(count) AS total FROM ai_usage WHERE guild_id = ? AND date = ?`,
            [guildId, date]
        );
        const totalServer = Number(guildCount?.total || 0);

        if (current >= maxUser || totalServer >= maxServer) {
            return { allowed: false, current, totalServer, limitUser: maxUser, limitServer: maxServer };
        }

        await database.run(
            `INSERT INTO ai_usage (guild_id, user_id, date, count)
             VALUES (?, ?, ?, 1)
             ON CONFLICT(guild_id, user_id, date)
             DO UPDATE SET count = count + 1`,
            [guildId, userId, date]
        );

        return { allowed: true, current: current + 1, totalServer: totalServer + 1, limitUser: maxUser, limitServer: maxServer };
    }

    static async setBirthday(guildId, userId, month, day) {
        await database.run(
            `INSERT INTO guild_birthdays (guild_id, user_id, month, day)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(guild_id, user_id)
             DO UPDATE SET month = excluded.month, day = excluded.day`,
            [guildId, userId, month, day]
        );
    }

    static async getBirthday(guildId, userId) {
        return database.get(
            `SELECT * FROM guild_birthdays WHERE guild_id = ? AND user_id = ?`,
            [guildId, userId]
        );
    }

    static async listBirthdays(guildId) {
        return database.all(
            `SELECT * FROM guild_birthdays WHERE guild_id = ? ORDER BY month, day`,
            [guildId]
        );
    }
}

module.exports = AiRepository;
