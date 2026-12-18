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
