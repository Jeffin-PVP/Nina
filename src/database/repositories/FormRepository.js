const database = require("../database");

class FormRepository {
    static async create({ guildId, name, description = "", createdBy }) {
        const result = await database.run(
            `INSERT INTO forms (guild_id, name, description, created_by)
             VALUES (?, ?, ?, ?)`,
            [guildId, name, description, createdBy || null]
        );
        return this.getById(guildId, result.insertId);
    }

    static async getById(guildId, formId) {
        return database.get(
            `SELECT * FROM forms WHERE guild_id = ? AND id = ?`,
            [guildId, formId]
        );
    }

    static async getByName(guildId, name) {
        return database.get(
            `SELECT * FROM forms WHERE guild_id = ? AND name = ? COLLATE NOCASE`,
            [guildId, name]
        );
    }

    static async list(guildId) {
        return database.all(
            `SELECT * FROM forms WHERE guild_id = ? ORDER BY created_at DESC, id DESC`,
            [guildId]
        );
    }

    static async update(guildId, formId, values) {
        const allowed = new Set([
            "name", "description", "questions_json", "review_channel_id",
            "review_role_id", "published_channel_id", "panel_message_id", "enabled"
        ]);
        const entries = Object.entries(values).filter(([key]) => allowed.has(key));
        if (!entries.length) return this.getById(guildId, formId);

        const assignments = entries.map(([key]) => `${key} = ?`).join(", ");
        await database.run(
            `UPDATE forms SET ${assignments}, updated_at = CURRENT_TIMESTAMP
             WHERE guild_id = ? AND id = ?`,
            [...entries.map(([, value]) => value), guildId, formId]
        );
        return this.getById(guildId, formId);
    }

    static async delete(guildId, formId) {
        await database.run(
            `DELETE FROM form_submission_notes WHERE guild_id = ? AND submission_id IN
             (SELECT id FROM form_submissions WHERE guild_id = ? AND form_id = ?)`,
            [guildId, guildId, formId]
        );
        await database.run(
            `DELETE FROM form_submissions WHERE guild_id = ? AND form_id = ?`,
            [guildId, formId]
        );
        return database.run(`DELETE FROM forms WHERE guild_id = ? AND id = ?`, [guildId, formId]);
    }

    static async createDraft({ guildId, formId, userId }) {
        const form = await this.getById(guildId, formId);
        if (!form) throw new Error("Formulário não encontrado.");
        await database.run(
            `DELETE FROM form_submissions
             WHERE guild_id = ? AND status = 'draft' AND created_at < datetime('now', '-1 day')`,
            [guildId]
        );
        const existing = await database.get(
            `SELECT id FROM form_submissions
             WHERE guild_id = ? AND form_id = ? AND user_id = ? AND status = 'draft'
             ORDER BY id DESC LIMIT 1`,
            [guildId, formId, userId]
        );
        if (existing) return this.getSubmission(guildId, existing.id);
        const result = await database.run(
            `INSERT INTO form_submissions (
                guild_id, form_id, user_id, form_name, form_description, questions_json
             ) VALUES (?, ?, ?, ?, ?, ?)`,
            [guildId, formId, userId, form.name, form.description, form.questions_json]
        );
        return this.getSubmission(guildId, result.insertId);
    }

    static async getSubmission(guildId, submissionId) {
        return database.get(
            `SELECT s.*, f.review_role_id
             FROM form_submissions s
             JOIN forms f ON f.id = s.form_id AND f.guild_id = s.guild_id
             WHERE s.guild_id = ? AND s.id = ?`,
            [guildId, submissionId]
        );
    }

    static async setCurrentQuestion(guildId, submissionId, current, next) {
        const result = await database.run(
            `UPDATE form_submissions
             SET current_question = ?, updated_at = CURRENT_TIMESTAMP
             WHERE guild_id = ? AND id = ? AND status = 'draft' AND current_question = ?`,
            [next, guildId, submissionId, current]
        );
        return result.changes === 1;
    }

    static async deleteDraft(guildId, submissionId) {
        return database.run(
            `DELETE FROM form_submissions
             WHERE guild_id = ? AND id = ? AND status = 'draft'`,
            [guildId, submissionId]
        );
    }

    static async saveAnswer(guildId, submissionId, questionIndex, answer) {
        const submission = await this.getSubmission(guildId, submissionId);
        if (!submission || submission.status !== "draft" || submission.current_question !== questionIndex) {
            return false;
        }

        const answers = JSON.parse(submission.answers_json || "{}");
        answers[String(questionIndex)] = answer;
        const result = await database.run(
            `UPDATE form_submissions
             SET answers_json = ?, current_question = ?, updated_at = CURRENT_TIMESTAMP
             WHERE guild_id = ? AND id = ? AND status = 'draft' AND current_question = ?`,
            [JSON.stringify(answers), questionIndex + 1, guildId, submissionId, questionIndex]
        );
        return result.changes === 1;
    }

    static async submitDraft(guildId, submissionId, questionCount) {
        const result = await database.run(
            `UPDATE form_submissions
             SET status = 'pending', submitted_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP
             WHERE guild_id = ? AND id = ? AND status = 'draft' AND current_question = ?`,
            [guildId, submissionId, questionCount]
        );
        return result.changes === 1;
    }

    static async setReviewMessage(guildId, submissionId, channelId, messageId) {
        await database.run(
            `UPDATE form_submissions
             SET review_channel_id = ?, review_message_id = ?, updated_at = CURRENT_TIMESTAMP
             WHERE guild_id = ? AND id = ? AND status != 'draft'`,
            [channelId, messageId, guildId, submissionId]
        );
    }

    static async listSubmissions(guildId, { formId, status, limit = 30 } = {}) {
        const conditions = ["s.guild_id = ?", "s.status != 'draft'"];
        const params = [guildId];
        if (formId) {
            conditions.push("s.form_id = ?");
            params.push(formId);
        }
        if (status) {
            conditions.push("s.status = ?");
            params.push(status);
        }
        params.push(Math.min(100, Math.max(1, Number(limit) || 30)));
        return database.all(
            `SELECT s.id, s.form_id, s.user_id, s.status, s.created_at,
                    s.submitted_at, s.reviewed_by, f.name AS form_name
             FROM form_submissions s
             JOIN forms f ON f.id = s.form_id AND f.guild_id = s.guild_id
             WHERE ${conditions.join(" AND ")}
             ORDER BY s.submitted_at DESC, s.id DESC
             LIMIT ?`,
            params
        );
    }

    static async setStatus(guildId, submissionId, status, reviewerId) {
        const result = await database.run(
            `UPDATE form_submissions
             SET status = ?, reviewed_by = ?, updated_at = CURRENT_TIMESTAMP
             WHERE guild_id = ? AND id = ? AND status != 'draft'`,
            [status, reviewerId, guildId, submissionId]
        );
        return result.changes === 1;
    }

    static async addNote(guildId, submissionId, authorId, note) {
        const result = await database.run(
            `INSERT INTO form_submission_notes (submission_id, guild_id, author_id, note)
             SELECT id, guild_id, ?, ? FROM form_submissions
             WHERE guild_id = ? AND id = ? AND status != 'draft'`,
            [authorId, note, guildId, submissionId]
        );
        return result.changes === 1;
    }

    static async listNotes(guildId, submissionId) {
        return database.all(
            `SELECT author_id, note, created_at FROM form_submission_notes
             WHERE guild_id = ? AND submission_id = ? ORDER BY id ASC`,
            [guildId, submissionId]
        );
    }
}

module.exports = FormRepository;
