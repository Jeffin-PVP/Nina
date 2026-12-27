const database = require("../database");

// A moeda é global; XP e nível continuam separados por servidor em economy_users.
class EconomyRepository {
    static async ensureGlobalUser(userId) {
        await database.run(
            `INSERT OR IGNORE INTO economy_global_users (user_id) VALUES (?)`,
            [userId]
        );
    }

    static async getUser(guildId, userId) {
        await database.run(
            `INSERT OR IGNORE INTO economy_users (guild_id, user_id) VALUES (?, ?)`,
            [guildId, userId]
        );
        await this.ensureGlobalUser(userId);

        const local = await database.get(
            `SELECT * FROM economy_users WHERE guild_id = ? AND user_id = ?`,
            [guildId, userId]
        );
        const global = await database.get(
            `SELECT wallet, bank, daily_at, work_at, created_at FROM economy_global_users WHERE user_id = ?`,
            [userId]
        );
        return { ...local, wallet: global.wallet, bank: global.bank,
            daily_at: global.daily_at, work_at: global.work_at };
    }

    static async update(guildId, userId, values) {
        await this.getUser(guildId, userId);
        const globalFields = ["wallet", "bank", "daily_at", "work_at"];
        const globalValues = Object.fromEntries(Object.entries(values).filter(([key]) => globalFields.includes(key)));
        const localValues = Object.fromEntries(Object.entries(values).filter(([key]) => !globalFields.includes(key)));
        for (const [table, fields, where] of [
            ["economy_global_users", globalValues, "user_id = ?"],
            ["economy_users", localValues, "guild_id = ? AND user_id = ?"]
        ]) {
            const keys = Object.keys(fields);
            if (!keys.length) continue;
            const params = [...keys.map(key => fields[key]), ...(table === "economy_global_users" ? [userId] : [guildId, userId])];
            await database.run(`UPDATE ${table} SET ${keys.map(key => `${key} = ?`).join(", ")} WHERE ${where}`, params);
        }
    }

    static async getWallet(guildId, userId) { return (await this.getUser(guildId, userId)).wallet; }
    static async setWallet(guildId, userId, amount) { return this.update(guildId, userId, { wallet: amount }); }

    static async addWallet(guildId, userId, amount) {
        if (!(amount > 0)) return;
        await this.ensureGlobalUser(userId);
        await database.run(`UPDATE economy_global_users SET wallet = wallet + ? WHERE user_id = ?`, [amount, userId]);
    }

    static async removeWallet(guildId, userId, amount) {
        if (!(amount > 0)) return;
        await this.ensureGlobalUser(userId);
        await database.run(`UPDATE economy_global_users SET wallet = MAX(0, wallet - ?) WHERE user_id = ?`, [amount, userId]);
    }

    static async tryRemoveWallet(guildId, userId, amount) {
        if (!(amount > 0)) return false;
        await this.ensureGlobalUser(userId);
        const result = await database.run(`UPDATE economy_global_users SET wallet = wallet - ? WHERE user_id = ? AND wallet >= ?`, [amount, userId, amount]);
        return result.changes > 0;
    }

    static async tryRemoveBank(guildId, userId, amount) {
        if (!(amount > 0)) return false;
        await this.ensureGlobalUser(userId);
        const result = await database.run(`UPDATE economy_global_users SET bank = bank - ? WHERE user_id = ? AND bank >= ?`, [amount, userId, amount]);
        return result.changes > 0;
    }

    static async tryClaimCooldown(guildId, userId, column, now, cooldownMs) {
        if (column !== "daily_at" && column !== "work_at") throw new TypeError(`Coluna de cooldown inválida: ${column}`);
        await this.ensureGlobalUser(userId);
        const result = await database.run(
            `UPDATE economy_global_users SET ${column} = ? WHERE user_id = ? AND (${column} IS NULL OR ${column} + ? <= ?)`,
            [now, userId, cooldownMs, now]
        );
        return result.changes > 0;
    }

    static async getBank(guildId, userId) { return (await this.getUser(guildId, userId)).bank; }
    static async setBank(guildId, userId, amount) { return this.update(guildId, userId, { bank: amount }); }
    static async addBank(guildId, userId, amount) {
        if (!(amount > 0)) return;
        await this.ensureGlobalUser(userId);
        await database.run(`UPDATE economy_global_users SET bank = bank + ? WHERE user_id = ?`, [amount, userId]);
    }
    static async removeBank(guildId, userId, amount) {
        if (!(amount > 0)) return;
        await this.ensureGlobalUser(userId);
        await database.run(`UPDATE economy_global_users SET bank = MAX(0, bank - ?) WHERE user_id = ?`, [amount, userId]);
    }

    static async getDaily(guildId, userId) { return (await this.getUser(guildId, userId)).daily_at || 0; }
    static async setDaily(guildId, userId, timestamp) { return this.update(guildId, userId, { daily_at: timestamp }); }
    static async getWork(guildId, userId) { return (await this.getUser(guildId, userId)).work_at || 0; }
    static async setWork(guildId, userId, timestamp) { return this.update(guildId, userId, { work_at: timestamp }); }

    static async getXP(guildId, userId) { return (await this.getUser(guildId, userId)).xp; }
    static async setXP(guildId, userId, xp) { return this.update(guildId, userId, { xp }); }
    static async addXP(guildId, userId, amount) {
        await this.getUser(guildId, userId);
        await database.run(`UPDATE economy_users SET xp = xp + ? WHERE guild_id = ? AND user_id = ?`, [amount, guildId, userId]);
    }
    static async getLevel(guildId, userId) { return (await this.getUser(guildId, userId)).level; }
    static async setLevel(guildId, userId, level) { return this.update(guildId, userId, { level }); }

    static async createTransaction(guildId, userId, type, amount, reason = null) {
        return this.addTransaction("GLOBAL", userId, amount, type, reason);
    }
    static async addTransaction(guildId, userId, amount, type, description = null) {
        await database.run(`INSERT INTO economy_transactions (guild_id, user_id, amount, type, description) VALUES ('GLOBAL', ?, ?, ?, ?)`, [userId, amount, type, description]);
    }
    static async getTransactions(guildId, userId, limit = 20) {
        return database.all(`SELECT * FROM economy_transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?`, [userId, limit]);
    }
    static async hasUser(guildId, userId) {
        return !!(await database.get(`SELECT 1 FROM economy_global_users WHERE user_id = ?`, [userId]));
    }
    static async resetUser(guildId, userId) {
        await this.update(guildId, userId, { wallet: 0, bank: 0, xp: 0, level: 1, daily_at: null, work_at: null });
    }
    static async deleteUser(guildId, userId) {
        await database.run(`DELETE FROM economy_global_users WHERE user_id = ?`, [userId]);
        await database.run(`DELETE FROM economy_users WHERE user_id = ?`, [userId]);
    }
    static async getLeaderboard(guildId, limit = 10) {
        return database.all(`SELECT user_id, wallet, bank, (wallet + bank) AS total FROM economy_global_users ORDER BY total DESC LIMIT ?`, [limit]);
    }

    static async adjustGlobalBalance(userId, action, amount, actorId, reason) {
        if (!Number.isSafeInteger(amount) || amount <= 0 || !["add", "remove"].includes(action)) {
            throw new TypeError("Ajuste econômico inválido.");
        }

        await this.ensureGlobalUser(userId);
        const db = database.db;
        const signedAmount = action === "add" ? amount : -amount;
        const type = action === "add" ? "OWNER_ADD" : "OWNER_REMOVE";
        const description = `${reason || "Ajuste pelo painel do dono"} (por ${actorId})`;

        db.exec("BEGIN IMMEDIATE");
        try {
            const result = action === "add"
                ? db.prepare("UPDATE economy_global_users SET wallet = wallet + ? WHERE user_id = ? AND wallet <= ?")
                    .run(amount, userId, Number.MAX_SAFE_INTEGER - amount)
                : db.prepare("UPDATE economy_global_users SET wallet = wallet - ? WHERE user_id = ? AND wallet >= ?")
                    .run(amount, userId, amount);

            if (Number(result.changes) !== 1) {
                db.exec("ROLLBACK");
                return { success: false };
            }

            db.prepare(
                "INSERT INTO economy_transactions (guild_id, user_id, amount, type, description) VALUES ('GLOBAL', ?, ?, ?, ?)"
            ).run(userId, signedAmount, type, description);
            const account = db.prepare("SELECT wallet FROM economy_global_users WHERE user_id = ?").get(userId);
            db.exec("COMMIT");
            return { success: true, wallet: account.wallet };
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            throw error;
        }
    }

    static async applyGameWalletDelta(userId, delta, type, description) {
        if (!Number.isSafeInteger(delta) || delta === 0 || !type) {
            throw new TypeError("Movimentação de jogo inválida.");
        }

        await this.ensureGlobalUser(userId);
        const db = database.db;
        const amount = Math.abs(delta);
        db.exec("BEGIN IMMEDIATE");
        try {
            const result = delta > 0
                ? db.prepare("UPDATE economy_global_users SET wallet = wallet + ? WHERE user_id = ? AND wallet <= ?")
                    .run(amount, userId, Number.MAX_SAFE_INTEGER - amount)
                : db.prepare("UPDATE economy_global_users SET wallet = wallet - ? WHERE user_id = ? AND wallet >= ?")
                    .run(amount, userId, amount);

            if (Number(result.changes) !== 1) {
                db.exec("ROLLBACK");
                return { success: false };
            }

            db.prepare(
                "INSERT INTO economy_transactions (guild_id, user_id, amount, type, description) VALUES ('GLOBAL', ?, ?, ?, ?)"
            ).run(userId, delta, type, description || null);
            const account = db.prepare("SELECT wallet FROM economy_global_users WHERE user_id = ?").get(userId);
            db.exec("COMMIT");
            return { success: true, wallet: account.wallet };
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            throw error;
        }
    }

    static async settleBattle(winnerId, loserId, bet, isDraw = false) {
        if (winnerId === loserId || !Number.isSafeInteger(bet) || bet <= 0) {
            throw new TypeError("Liquidação de batalha inválida.");
        }

        await this.ensureGlobalUser(winnerId);
        await this.ensureGlobalUser(loserId);
        const db = database.db;
        db.exec("BEGIN IMMEDIATE");
        try {
            const payout = isDraw ? bet : bet * 2;
            const winners = isDraw ? [winnerId, loserId] : [winnerId];
            for (const userId of winners) {
                const result = db.prepare(
                    "UPDATE economy_global_users SET wallet = wallet + ? WHERE user_id = ? AND wallet <= ?"
                ).run(payout, userId, Number.MAX_SAFE_INTEGER - payout);
                if (Number(result.changes) !== 1) {
                    db.exec("ROLLBACK");
                    return { success: false };
                }
                db.prepare(
                    "INSERT INTO economy_transactions (guild_id, user_id, amount, type, description) VALUES ('GLOBAL', ?, ?, ?, ?)"
                ).run(
                    userId,
                    payout,
                    isDraw ? "BATTLE_REFUND" : "BATTLE_WIN",
                    isDraw ? "Empate: aposta devolvida" : `Vitória na batalha contra ${loserId}`
                );
            }
            db.exec("COMMIT");
            return { success: true, payout };
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            throw error;
        }
    }

    static async enterJackpot(guildId, roundId, userId, amount) {
        if (!Number.isSafeInteger(amount) || amount <= 0) {
            throw new TypeError("Entrada de jackpot inválida.");
        }
        await this.ensureGlobalUser(userId);
        const db = database.db;
        db.exec("BEGIN IMMEDIATE");
        try {
            const debit = db.prepare(
                "UPDATE economy_global_users SET wallet = wallet - ? WHERE user_id = ? AND wallet >= ?"
            ).run(amount, userId, amount);
            if (Number(debit.changes) !== 1) {
                db.exec("ROLLBACK");
                return { success: false };
            }
            db.prepare(
                "INSERT INTO economy_transactions (guild_id, user_id, amount, type, description) VALUES ('GLOBAL', ?, ?, 'JACKPOT_BET', ?)"
            ).run(userId, -amount, `Entrada no jackpot: ${amount} Níqueis`);
            db.prepare(
                "INSERT INTO economy_jackpot_entries (round_id, guild_id, user_id, amount) VALUES (?, ?, ?, ?)"
            ).run(roundId, guildId, userId, amount);
            db.exec("COMMIT");
            return { success: true };
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            throw error;
        }
    }

    static async settleJackpot(roundId, winnerId) {
        const db = database.db;
        db.exec("BEGIN IMMEDIATE");
        try {
            const entries = db.prepare(
                "SELECT user_id, amount FROM economy_jackpot_entries WHERE round_id = ?"
            ).all(roundId);
            const payout = entries.reduce((sum, entry) => sum + Number(entry.amount), 0);
            if (!entries.length || !Number.isSafeInteger(payout)
                || !entries.some(entry => entry.user_id === winnerId)) {
                db.exec("ROLLBACK");
                return { success: false };
            }

            const credit = db.prepare(
                "UPDATE economy_global_users SET wallet = wallet + ? WHERE user_id = ? AND wallet <= ?"
            ).run(payout, winnerId, Number.MAX_SAFE_INTEGER - payout);
            if (Number(credit.changes) !== 1) {
                db.exec("ROLLBACK");
                return { success: false };
            }
            db.prepare(
                "INSERT INTO economy_transactions (guild_id, user_id, amount, type, description) VALUES ('GLOBAL', ?, ?, 'JACKPOT_WIN', ?)"
            ).run(winnerId, payout, `Jackpot ganho entre ${entries.length} participantes`);
            db.prepare("DELETE FROM economy_jackpot_entries WHERE round_id = ?").run(roundId);
            db.exec("COMMIT");
            return { success: true, payout, participants: entries.length };
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            throw error;
        }
    }

    static async refundJackpotRound(roundId, description = "Jackpot cancelado; aposta devolvida") {
        const db = database.db;
        db.exec("BEGIN IMMEDIATE");
        try {
            const entries = db.prepare(
                "SELECT user_id, amount FROM economy_jackpot_entries WHERE round_id = ?"
            ).all(roundId);
            if (!entries.length) {
                db.exec("ROLLBACK");
                return { success: false };
            }
            for (const entry of entries) {
                const amount = Number(entry.amount);
                const credit = db.prepare(
                    "UPDATE economy_global_users SET wallet = wallet + ? WHERE user_id = ? AND wallet <= ?"
                ).run(amount, entry.user_id, Number.MAX_SAFE_INTEGER - amount);
                if (Number(credit.changes) !== 1) {
                    db.exec("ROLLBACK");
                    return { success: false };
                }
                db.prepare(
                    "INSERT INTO economy_transactions (guild_id, user_id, amount, type, description) VALUES ('GLOBAL', ?, ?, 'JACKPOT_REFUND', ?)"
                ).run(entry.user_id, amount, description);
            }
            db.prepare("DELETE FROM economy_jackpot_entries WHERE round_id = ?").run(roundId);
            db.exec("COMMIT");
            return { success: true, participants: entries.length };
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            throw error;
        }
    }

    static async refundInterruptedJackpots() {
        const rounds = await database.all(
            "SELECT DISTINCT round_id FROM economy_jackpot_entries"
        );
        for (const { round_id: roundId } of rounds) {
            const refund = await this.refundJackpotRound(roundId, "Jackpot interrompido por reinício; aposta devolvida");
            if (!refund.success) {
                throw new Error(`Não foi possível devolver as apostas do jackpot interrompido ${roundId}.`);
            }
        }
        return rounds.length;
    }

    static async getGuildLevelLeaderboard(guildId, limit = 10) {
        return database.all(
            `SELECT user_id, xp, level
             FROM economy_users
             WHERE guild_id = ?
             ORDER BY xp DESC, level DESC, user_id ASC
             LIMIT ?`,
            [guildId, limit]
        );
    }

    static async transfer(guildId, fromUserId, toUserId, amount) {
        if (!Number.isSafeInteger(amount) || amount <= 0 || fromUserId === toUserId) return false;
        await this.ensureGlobalUser(fromUserId);
        await this.ensureGlobalUser(toUserId);

        // Transação SQLite única: nunca debita sem creditar, nem duplica transferências.
        const db = database.db;
        db.exec("BEGIN IMMEDIATE");
        try {
            const debit = db.prepare(
                `UPDATE economy_global_users SET wallet = wallet - ? WHERE user_id = ? AND wallet >= ?`
            ).run(amount, fromUserId, amount);
            if (Number(debit.changes) !== 1) {
                db.exec("ROLLBACK");
                return false;
            }
            db.prepare(`UPDATE economy_global_users SET wallet = wallet + ? WHERE user_id = ?`).run(amount, toUserId);
            db.prepare(`INSERT INTO economy_transactions (guild_id, user_id, amount, type, description) VALUES ('GLOBAL', ?, ?, 'PAY', ?)`)
                .run(fromUserId, -amount, `Transferência para ${toUserId}`);
            db.prepare(`INSERT INTO economy_transactions (guild_id, user_id, amount, type, description) VALUES ('GLOBAL', ?, ?, 'PAY', ?)`)
                .run(toUserId, amount, `Recebido de ${fromUserId}`);
            db.exec("COMMIT");
            return true;
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            throw error;
        }
    }
}

module.exports = EconomyRepository;
