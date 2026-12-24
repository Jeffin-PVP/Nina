const test = require("node:test");
const assert = require("node:assert/strict");

const FormManager = require("../src/managers/FormManager");
const FormRepository = require("../src/database/repositories/FormRepository");
const database = require("../src/database/database");
const formHandler = require("../src/interactions/forms/handler");

test("validates form questions, supported answers, and invalid choices", () => {
    const questions = FormManager.normalizeQuestions([
        { title: "Nome", type: "short", required: true },
        { title: "Motivo", type: "paragraph", required: false },
        { title: "Área", type: "single", choices: ["Suporte", "Design"] },
        { title: "Interesses", type: "multiple", choices: ["Jogos", "Arte"], required: false },
        { title: "Maior de idade?", type: "yesno" }
    ]);

    assert.equal(questions.length, 5);
    assert.equal(FormManager.validateAnswer(questions[0], "  Nina  "), "Nina");
    assert.deepEqual(FormManager.validateAnswer(questions[2], ["1"]), ["Design"]);
    assert.deepEqual(FormManager.validateAnswer(questions[3], ["0", "1"]), ["Jogos", "Arte"]);
    assert.deepEqual(FormManager.validateAnswer(questions[3], []), []);
    assert.throws(() => FormManager.validateAnswer(questions[0], ""), /obrigatória/);
    assert.throws(() => FormManager.validateAnswer(questions[2], ["9"]), /não é válida/);
    assert.throws(() => FormManager.normalizeQuestion({
        title: "Escolha",
        type: "single",
        choices: ["Sim", "sim"]
    }), /não podem se repetir/);

    const review = FormManager.buildReviewMessage(
        { name: "Candidatura", questions_json: JSON.stringify(questions), review_role_id: null },
        { id: 8, user_id: "member", status: "pending", answers_json: "{}" }
    );
    assert.equal(review.embeds[0].data.fields.length, 5);
    assert.equal(review.components.length, 2);
});

test("submission drafts preserve their question version and only advance in order", async () => {
    const guildId = `form-test-${Date.now()}-${Math.random()}`;
    let form;
    let submission;
    try {
        form = await FormRepository.create({
            guildId,
            name: "Teste formulário",
            description: "Teste",
            createdBy: "tester"
        });
        const questions = FormManager.normalizeQuestions([
            { title: "Apelido", type: "short" },
            { title: "Equipe", type: "single", choices: ["A", "B"] }
        ]);
        await FormRepository.update(guildId, form.id, { questions_json: JSON.stringify(questions) });
        submission = await FormRepository.createDraft({
            guildId,
            formId: form.id,
            userId: "member"
        });

        await FormRepository.update(guildId, form.id, { questions_json: "[]" });
        assert.equal(FormManager.getQuestions(await FormRepository.getSubmission(guildId, submission.id)).length, 2);

        assert.equal(await FormRepository.saveAnswer(guildId, submission.id, 1, "A"), false);
        assert.equal(await FormRepository.saveAnswer(guildId, submission.id, 0, "Nina"), true);
        assert.equal(await FormRepository.submitDraft(guildId, submission.id, 2), false);
        assert.equal(await FormRepository.saveAnswer(guildId, submission.id, 1, "B"), true);
        assert.equal(await FormRepository.submitDraft(guildId, submission.id, 2), true);

        assert.equal(await FormRepository.setStatus(guildId, submission.id, "reviewing", "staff"), true);
        assert.equal(await FormRepository.addNote(guildId, submission.id, "staff", "Revisar disponibilidade"), true);
        assert.equal((await FormRepository.listNotes(guildId, submission.id)).length, 1);
        assert.equal((await FormRepository.listSubmissions(guildId))[0].status, "reviewing");
    } finally {
        if (form) await FormRepository.delete(guildId, form.id);
        await database.run("DELETE FROM forms WHERE guild_id = ?", [guildId]);
    }
});

test("resuming and submitting a draft keeps its original questions after the form is edited", async () => {
    const guildId = `form-resume-test-${Date.now()}-${Math.random()}`;
    let form;
    try {
        form = await FormRepository.create({
            guildId,
            name: "Inscrição",
            description: "Versão inicial",
            createdBy: "tester"
        });
        const initialQuestions = FormManager.normalizeQuestions([
            { title: "Apelido", type: "short" }
        ]);
        await FormRepository.update(guildId, form.id, {
            questions_json: JSON.stringify(initialQuestions),
            enabled: 1,
            review_channel_id: "review"
        });

        const reviewChannel = {
            id: "review",
            isTextBased: () => true,
            isThread: () => false,
            send: async payload => {
                interaction.reviewMessage = payload;
                return { id: "review-message" };
            }
        };
        const interaction = {
            customId: `forms:start:${form.id}`,
            guildId,
            user: { id: "member" },
            guild: { channels: { cache: new Map([["review", reviewChannel]]) } },
            reply: async payload => {
                interaction.response = payload;
                return payload;
            },
            showModal: async modal => { interaction.modal = modal; },
            update: async payload => { interaction.response = payload; return payload; }
        };
        await formHandler.handleButton(interaction);
        const draft = await FormRepository.createDraft({
            guildId,
            formId: form.id,
            userId: interaction.user.id
        });

        await FormRepository.update(guildId, form.id, {
            questions_json: JSON.stringify(FormManager.normalizeQuestions([
                { title: "Equipe", type: "short" },
                { title: "Disponibilidade", type: "short" }
            ]))
        });
        await formHandler.handleButton(interaction);

        assert.match(interaction.response.content, /Apelido/);
        assert.doesNotMatch(interaction.response.content, /Equipe/);

        interaction.customId = `forms:answer:${draft.id}:0`;
        await formHandler.handleButton(interaction);
        interaction.customId = interaction.modal.data.custom_id;
        interaction.fields = { getTextInputValue: () => "Nina" };
        await formHandler.handleModal(interaction);

        interaction.customId = `forms:submit:${draft.id}`;
        await formHandler.handleButton(interaction);
        assert.match(interaction.response.content, /Formulário enviado/);
        assert.equal(interaction.reviewMessage.embeds[0].data.fields[0].name, "1. Apelido");
    } finally {
        if (form) await FormRepository.delete(guildId, form.id);
        await database.run("DELETE FROM forms WHERE guild_id = ?", [guildId]);
    }
});

test("failed panel persistence removes the message sent to Discord", async () => {
    let deleted = false;
    const guildId = `form-publish-test-${Date.now()}-${Math.random()}`;
    await assert.rejects(FormManager.publishPanel({
        guildId,
        form: { id: 1, name: "Inscrição", description: "" },
        channel: {
            id: "public",
            send: async () => ({
                id: "message",
                delete: async () => { deleted = true; }
            })
        },
        reviewChannel: { id: "review" },
        reviewRoleId: null
    }), /não existe mais/);
    assert.equal(deleted, true);
});
