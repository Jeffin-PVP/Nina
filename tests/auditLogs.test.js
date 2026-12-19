const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const test = require("node:test");

const LogCategories = require("../src/managers/LogCategories");
const LogTypes = require("../src/managers/LogTypes");
const LogBuilder = require("../src/managers/logs/LogBuilder");
const GuildRepository = require("../src/database/repositories/GuildRepository");
const LogManager = require("../src/managers/LogManager");
const database = require("../src/database/database");

test("categorias de mensagens e voz cobrem reações e atualizações de estado", () => {
    assert.equal(LogCategories.CATEGORY_OF[LogTypes.MESSAGE_REACTION_ADD], "mensagens");
    assert.equal(LogCategories.CATEGORY_OF[LogTypes.MESSAGE_REACTION_REMOVE], "mensagens");
    assert.equal(LogCategories.CATEGORY_OF[LogTypes.VOICE_STATE_UPDATE], "voz");
});

test("logs de reação mostram a mensagem associada", () => {
    const embed = LogBuilder.create({
        type: LogTypes.MESSAGE_REACTION_ADD,
        target: { tag: "Membro#0001" },
        channel: { toString: () => "#geral" },
        extra: {
            emoji: "👍",
            messageUrl: "https://discord.com/channels/1/2/3",
            messageContent: "Mensagem de teste"
        }
    }).toJSON();

    assert.equal(embed.url, "https://discord.com/channels/1/2/3");
    assert.equal(embed.fields.find(field => field.name === "😀 Reação").value, "👍");
    assert.equal(embed.fields.find(field => field.name === "📝 Mensagem").value, "Mensagem de teste");
});

test("logs de voz detalham cada alteração de estado", () => {
    const embed = LogBuilder.create({
        type: LogTypes.VOICE_STATE_UPDATE,
        target: { tag: "Membro#0001" },
        extra: {
            channel: "Sala",
            changes: ["Microfone próprio: desativado → ativado"]
        }
    }).toJSON();

    assert.equal(embed.fields.find(field => field.name === "✏️ Alterações").value, "Microfone próprio: desativado → ativado");
});

test("alternância global pausa e retoma o envio de logs sem perder o canal", async () => {
    const guildId = `audit-${randomUUID()}`;
    let sent = 0;
    const guild = {
        id: guildId,
        channels: {
            fetch: async () => ({
                send: async () => {
                    sent += 1;
                }
            })
        }
    };

    try {
        await GuildRepository.setLogChannel({ guildId, channelId: "audit-channel" });
        await GuildRepository.setLogsEnabled(guildId, false);

        assert.equal(await GuildRepository.getLogChannel(guildId), "audit-channel");
        assert.equal(await LogManager.send({ type: "AUDIT_TEST", guild }), false);
        assert.equal(sent, 0);

        await GuildRepository.setLogsEnabled(guildId, true);
        assert.equal(await LogManager.send({ type: "AUDIT_TEST", guild }), true);
        assert.equal(sent, 1);
    } finally {
        await database.run("DELETE FROM guild_settings WHERE guild_id = ?", [guildId]);
    }
});
