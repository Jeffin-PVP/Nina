const test = require("node:test");
const assert = require("node:assert/strict");
const { MessageFlags } = require("discord.js");

const { parseOptions, buildPanel, MAX_OPTIONS } = require("../src/managers/TicketPanelManager");

test("opções do menu aceitam rótulos e descrições editáveis", () => {
    assert.deepEqual(parseOptions("Suporte | Atendimento geral\nFinanceiro"), [
        { label: "Suporte", description: "Atendimento geral" },
        { label: "Financeiro", description: "" }
    ]);
});

test("opções do menu rejeitam duplicatas, campos vazios e limites do Discord", () => {
    assert.throws(() => parseOptions("Suporte\nsuporte"), /aparece mais de uma vez/);
    assert.throws(() => parseOptions("| Sem rótulo"), /rótulo da opção/);
    assert.throws(() => parseOptions("S".repeat(101)), /1 a 100 caracteres/);
    assert.throws(() => parseOptions(Array.from({ length: MAX_OPTIONS + 1 }, (_, i) => `Opção ${i}`).join("\n")), /1 a 25 opções/);
});

test("painel Components V2 publica container com menu e sem embed", () => {
    const payload = buildPanel({
        title: "Atendimento",
        description: "Escolha o assunto.",
        format: "v2",
        trigger: "menu",
        options: [{ label: "Suporte", description: "Ajuda geral" }]
    });

    assert.equal(payload.flags, MessageFlags.IsComponentsV2);
    assert.equal(payload.embeds, undefined);
    const components = payload.components[0].toJSON().components;
    const menu = components.find(component => component.type === 1).components[0];
    assert.equal(menu.custom_id, "ticket_open_select");
    assert.deepEqual(menu.options.map(option => option.value), ["Suporte"]);
});

test("painel de embed mantém o botão legado de abertura", () => {
    const payload = buildPanel({
        title: "Atendimento",
        description: "Fale com a equipe.",
        format: "embed",
        trigger: "button",
        options: []
    });

    assert.equal(payload.embeds.length, 1);
    assert.equal(payload.components[0].toJSON().components[0].custom_id, "ticket_open");
});

test("tela de tickets do /config expõe toda a configuração e publicação", async () => {
    const ConfigPanelManager = require("../src/managers/ConfigPanelManager");
    const database = require("../src/database/database");
    const TicketRepository = require("../src/database/repositories/TicketRepository");
    const guildId = `ticket-config-test-${Date.now()}-${Math.random()}`;
    const interaction = {
        guild: {
            id: guildId,
            channels: { cache: { get: () => null } }
        }
    };

    try {
        const collectIds = payload => {
            const ids = new Set();
            let count = 0;
            const visit = component => {
                count++;
                if (component.custom_id) ids.add(component.custom_id);
                for (const child of component.components || []) visit(child);
                if (component.accessory) visit(component.accessory);
            };
            visit(payload.components[0].toJSON());
            return { ids, count };
        };
        let payload = await ConfigPanelManager.build(interaction, "tickets");
        let { ids, count } = collectIds(payload);
        assert.ok(count <= 40, `tela padrão usa ${count} componentes`);

        for (const id of [
            "config_ticket_mode",
            "config_channel:tickets",
            "config_channel:tickets_panel",
            "config_role:tickets",
            "config_ticket_format",
            "config_ticket_trigger",
            "config_ticket:edit_panel",
            "config_ticket:publish"
        ]) {
            assert.ok(ids.has(id), `controle ausente: ${id}`);
        }

        await TicketRepository.setConfig(guildId, { mode: "channel", panel_trigger: "menu" });
        payload = await ConfigPanelManager.build(interaction, "tickets");
        ({ ids, count } = collectIds(payload));
        assert.ok(count <= 40, `tela de canal/menu usa ${count} componentes`);
        assert.ok(ids.has("config_channel:tickets_category"));
        assert.ok(ids.has("config_ticket:edit_options"));
    } finally {
        await database.run("DELETE FROM ticket_config WHERE guild_id = ?", [guildId]);
    }
});
