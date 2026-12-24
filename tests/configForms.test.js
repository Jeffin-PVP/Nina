const test = require("node:test");
const assert = require("node:assert/strict");

const ConfigPanelManager = require("../src/managers/ConfigPanelManager");
const { E } = require("../src/config/emojiRegistry");
const FormManager = require("../src/managers/FormManager");
const FormRepository = require("../src/database/repositories/FormRepository");
const database = require("../src/database/database");
const ConfigPanelHandler = require("../src/interactions/config/panelHandler");

test("/config exposes form management with the requested icon", async () => {
    const category = ConfigPanelManager.CATEGORY_OPTIONS.find(option => option.value === "forms");
    assert.ok(category);
    assert.equal(category.emoji, E("ui_title"));

    const payload = await ConfigPanelManager.build({
        guild: { id: `config-forms-test-${Date.now()}-${Math.random()}` }
    }, "forms");
    assert.match(JSON.stringify(payload.components[0].toJSON()), /config_form:create/);
});

test("/config form editor renders controls for an existing form", async () => {
    const guildId = `config-forms-editor-${Date.now()}-${Math.random()}`;
    let form;
    try {
        form = await FormRepository.create({
            guildId,
            name: "Inscrição",
            description: "Formulário de teste",
            createdBy: "tester"
        });
        await FormRepository.update(guildId, form.id, {
            questions_json: JSON.stringify(FormManager.normalizeQuestions([
                { title: "Nome", type: "short" }
            ]))
        });

        const payload = await ConfigPanelManager.build({
            guild: { id: guildId, channels: { cache: new Map() } }
        }, "forms", { formId: form.id, page: 0 });
        const rendered = JSON.stringify(payload.components[0].toJSON());
        assert.match(rendered, /config_form:publish/);
        assert.match(rendered, /config_channel:form_public/);
        assert.match(rendered, /config_form:remove_question/);
    } finally {
        if (form) await FormRepository.delete(guildId, form.id);
        await database.run("DELETE FROM forms WHERE guild_id = ?", [guildId]);
    }
});

test("/config modal creates a form and adds a question", async () => {
    const guildId = `config-forms-modal-${Date.now()}-${Math.random()}`;
    let form;
    const values = {};
    const interaction = {
        customId: "config_submit:form_create",
        guild: { id: guildId, channels: { cache: new Map() } },
        user: { id: "tester" },
        memberPermissions: { has: () => true },
        fields: { getTextInputValue: key => values[key] || "" },
        reply: async payload => { interaction.response = payload; return payload; }
    };

    try {
        values.nome = "Inscrição via config";
        values.descricao = "Descrição do formulário";
        await ConfigPanelHandler.modal(interaction);
        form = await FormRepository.getByName(guildId, values.nome);
        assert.ok(form);

        interaction.customId = `config_submit:form_question:${form.id}:0`;
        values.pergunta = "Qual seu nome?";
        values.tipo = "short";
        values.obrigatoria = "não";
        await ConfigPanelHandler.modal(interaction);

        const questions = FormManager.getQuestions(await FormRepository.getById(guildId, form.id));
        assert.equal(questions.length, 1);
        assert.equal(questions[0].required, false);
    } finally {
        if (form) await FormRepository.delete(guildId, form.id);
        await database.run("DELETE FROM forms WHERE guild_id = ?", [guildId]);
    }
});
