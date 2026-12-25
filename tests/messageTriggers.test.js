const test = require("node:test");
const assert = require("node:assert/strict");
const { PermissionFlagsBits } = require("discord.js");

const MessageTriggerManager = require("../src/managers/MessageTriggerManager");
const MessageTriggerRepository = require("../src/database/repositories/MessageTriggerRepository");
const database = require("../src/database/database");
const ConfigPanelManager = require("../src/managers/ConfigPanelManager");

test("/gatilho keeps required options before optional options", () => {
    const command = require("../src/commands/Community/gatilho").data.toJSON();
    for (const subcommand of command.options) {
        let foundOptional = false;
        const names = new Set();
        for (const option of subcommand.options || []) {
            assert.equal(names.has(option.name), false, `${subcommand.name}.${option.name} is duplicated`);
            names.add(option.name);
            if (!option.required) foundOptional = true;
            assert.equal(option.required && foundOptional, false, `${subcommand.name}.${option.name} is required after an optional option`);
        }
    }
});

test("/config exposes a trigger editor with its own category", async () => {
    const option = ConfigPanelManager.CATEGORY_OPTIONS.find(category => category.value === "triggers");
    assert.ok(option);
    const guildId = `trigger-panel-${Date.now()}-${Math.random()}`;
    let trigger;
    try {
        trigger = await MessageTriggerRepository.create({
            guild_id: guildId,
            created_by: "tester",
            ...MessageTriggerManager.normalizeTrigger({
                name: "Ajuda",
                match_mode: "contains",
                match_text: "ajuda",
                action: "react",
                action_value: "👋"
            })
        });
        const payload = await ConfigPanelManager.build({
            guild: { id: guildId }
        }, "triggers", { triggerId: trigger.id });
        const rendered = JSON.stringify(payload.components[0].toJSON());
        assert.match(rendered, /config_trigger:toggle/);
        assert.match(rendered, /config_role:trigger_roles/);
        assert.match(rendered, /config_channel:trigger_channels/);
        assert.match(rendered, /config_user:trigger_users/);
    } finally {
        if (trigger) await MessageTriggerRepository.delete(guildId, trigger.id);
        await database.run("DELETE FROM message_triggers WHERE guild_id = ?", [guildId]);
    }
});

test("normalizes trigger filters, actions, and bounded time settings", () => {
    const trigger = MessageTriggerManager.normalizeTrigger({
        name: "Mensagens de suporte",
        match_mode: "contains",
        match_text: "ajuda",
        role_ids: ["role-1", "role-1"],
        channel_ids: ["channel-1"],
        count_threshold: 3,
        window_seconds: 90,
        schedule_days: [1, 3, 5],
        schedule_start: "09:00",
        schedule_end: "17:30",
        timezone: "America/Sao_Paulo",
        action: "reply",
        action_value: "Olá, {displayName}!"
    });

    assert.deepEqual(trigger.role_ids, ["role-1"]);
    assert.equal(trigger.count_threshold, 3);
    assert.equal(trigger.action, "reply");
    assert.throws(() => MessageTriggerManager.normalizeTrigger({
        name: "Ban inválido",
        match_mode: "any",
        action: "ban",
        count_threshold: 101
    }), /entre 1 e 100/);
    assert.throws(() => MessageTriggerManager.normalizeTrigger({
        name: "Horário inválido",
        match_mode: "any",
        action: "delete",
        schedule_start: "25:00",
        schedule_end: "17:00"
    }), /HH:MM/);
});

test("matches text, selected audience, and scheduled local time", () => {
    const trigger = {
        match_mode: "contains",
        match_text: "AJUDA",
        role_ids_json: '["role-1"]',
        channel_ids_json: '["channel-1"]',
        user_ids_json: "[]",
        schedule_days_json: "[1]",
        schedule_start: "09:00",
        schedule_end: "10:00",
        timezone: "UTC"
    };
    const message = {
        content: "Preciso de ajuda",
        channelId: "channel-1",
        author: { id: "member" },
        member: { roles: { cache: { has: roleId => roleId === "role-1" } } }
    };
    const mondayInRange = new Date("2024-01-01T09:30:00Z").getTime();
    const mondayOutsideRange = new Date("2024-01-01T10:30:00Z").getTime();
    assert.equal(MessageTriggerManager.matchesMessage(trigger, message, mondayInRange), true);
    assert.equal(MessageTriggerManager.matchesMessage(trigger, message, mondayOutsideRange), false);
    assert.equal(MessageTriggerManager.matchesMessage({
        ...trigger,
        channel_ids_json: '["other-channel"]'
    }, message, mondayInRange), false);
});

test("fires only once for a member during each rolling window", async () => {
    const guildId = `trigger-window-${Date.now()}-${Math.random()}`;
    let trigger;
    try {
        trigger = await MessageTriggerRepository.create({
            guild_id: guildId,
            created_by: "tester",
            ...MessageTriggerManager.normalizeTrigger({
                name: "Contagem",
                match_mode: "any",
                action: "delete",
                count_threshold: 2,
                window_seconds: 60
            })
        });
        const firedAt = 1_000_000;
        const count = await MessageTriggerRepository.recordMatch({
            guildId,
            triggerId: trigger.id,
            userId: "member",
            messageId: "message-1",
            matchedAt: firedAt,
            windowSeconds: 60,
            countThreshold: 2
        });
        assert.equal(count, 1);
        assert.equal(await MessageTriggerRepository.claimWindow({
            guildId,
            triggerId: trigger.id,
            userId: "member",
            firedAt,
            windowSeconds: 60
        }), true);
        assert.equal(await MessageTriggerRepository.claimWindow({
            guildId,
            triggerId: trigger.id,
            userId: "member",
            firedAt: firedAt + 59_999,
            windowSeconds: 60
        }), false);
        assert.equal(await MessageTriggerRepository.claimWindow({
            guildId,
            triggerId: trigger.id,
            userId: "member",
            firedAt: firedAt + 60_000,
            windowSeconds: 60
        }), true);
    } finally {
        if (trigger) await MessageTriggerRepository.delete(guildId, trigger.id);
        await database.run("DELETE FROM message_triggers WHERE guild_id = ?", [guildId]);
    }
});

test("automatic ban rules do not act on administrators", async () => {
    const guildId = `trigger-ban-guard-${Date.now()}-${Math.random()}`;
    let trigger;
    let banCalls = 0;
    try {
        trigger = await MessageTriggerRepository.create({
            guild_id: guildId,
            created_by: "tester",
            ...MessageTriggerManager.normalizeTrigger({
                name: "Proteção",
                match_mode: "any",
                action: "ban"
            })
        });
        const message = {
            id: `message-${Date.now()}`,
            createdTimestamp: Date.now(),
            guild: {
                id: guildId,
                ownerId: "owner",
                members: { ban: async () => { banCalls += 1; } }
            },
            guildId,
            channelId: "channel",
            author: { id: "admin", username: "admin", bot: false },
            member: {
                id: "admin",
                permissions: { has: permission => permission === PermissionFlagsBits.Administrator }
            },
            client: { user: { id: "bot" } }
        };
        assert.equal(await MessageTriggerManager.handleMessage(message), false);
        assert.equal(banCalls, 0);
    } finally {
        if (trigger) await MessageTriggerRepository.delete(guildId, trigger.id);
        await database.run("DELETE FROM message_triggers WHERE guild_id = ?", [guildId]);
    }
});
