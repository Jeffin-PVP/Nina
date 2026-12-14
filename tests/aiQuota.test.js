const test = require("node:test");
const assert = require("node:assert/strict");

const AiRepository = require("../src/database/repositories/AiRepository");
const database = require("../src/database/database");

test("limite pessoal da IA é compartilhado entre servidores e pode ser ilimitado", async () => {
    const userId = `ai-quota-${Date.now()}-${Math.random()}`;
    const guildA = `ai-quota-a-${Date.now()}`;
    const guildB = `ai-quota-b-${Date.now()}`;
    const date = "2099-12-30";

    await AiRepository.setUserDailyLimit(userId, 1);

    try {
        const first = await AiRepository.consumeUsageWithGlobalLimit(guildA, userId, 1, 100, date);
        const second = await AiRepository.consumeUsageWithGlobalLimit(guildB, userId, 1, 100, date);

        assert.equal(first.allowed, true);
        assert.equal(second.allowed, false);
        assert.equal(second.reason, "user");
        assert.equal(second.current, 1);

        const users = await AiRepository.listGlobalDailyUsers({ date, limit: 101 });
        const listedUser = users.find(user => user.user_id === userId);
        assert.ok(listedUser);
        assert.equal(listedUser.configured, 1);
        assert.equal(listedUser.daily_limit, 1);
        assert.equal(listedUser.used, 1);

        await AiRepository.setUserDailyLimit(userId, null);
        const unlimited = await AiRepository.consumeGlobalDailyUsage(userId, null, date);
        assert.equal(unlimited.allowed, true);
        assert.equal(await AiRepository.getGlobalDailyUsage(userId, date), 2);
    } finally {
        await AiRepository.removeUserDailyLimit(userId);
        await database.run("DELETE FROM ai_user_daily_usage WHERE user_id = ? AND date = ?", [userId, date]);
        await database.run("DELETE FROM ai_usage WHERE user_id = ? AND date = ?", [userId, date]);
    }
});
