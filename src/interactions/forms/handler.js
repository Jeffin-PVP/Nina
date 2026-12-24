const {
    ActionRowBuilder,
    AttachmentBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags
} = require("discord.js");

const FormRepository = require("../../database/repositories/FormRepository");
const FormManager = require("../../managers/FormManager");

function parseId(value) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id < 1) throw new Error("Identificador de formulário inválido.");
    return id;
}

function getGuildId(interaction) {
    if (!interaction.guildId) throw new Error("Este recurso só pode ser usado em um servidor.");
    return interaction.guildId;
}

async function getDraft(interaction, submissionId, questionIndex) {
    const submission = await FormRepository.getSubmission(getGuildId(interaction), submissionId);
    if (!submission || submission.status !== "draft" || submission.user_id !== interaction.user.id) {
        throw new Error("Este preenchimento expirou ou não pertence a você. Inicie o formulário novamente.");
    }
    if (questionIndex !== undefined && submission.current_question !== questionIndex) {
        throw new Error("Esta etapa já foi respondida. Continue pelo formulário mais recente.");
    }
    return submission;
}

async function showStep(interaction, submission, index, mode = "update") {
    const payload = FormManager.buildQuestionPrompt({
        name: submission.form_name,
        description: submission.form_description,
        questions_json: submission.questions_json
    }, submission, index);
    if (mode === "reply") {
        return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
    }
    return interaction.update(payload);
}

async function start(interaction, formId) {
    const guildId = getGuildId(interaction);
    const form = await FormRepository.getById(guildId, formId);
    if (!form?.enabled) {
        return interaction.reply({
            content: "Este formulário não está disponível no momento.",
            flags: MessageFlags.Ephemeral
        });
    }
    const questions = FormManager.getQuestions(form);
    if (!questions.length) {
        return interaction.reply({
            content: "Este formulário ainda não tem perguntas.",
            flags: MessageFlags.Ephemeral
        });
    }
    const submission = await FormRepository.createDraft({
        guildId,
        formId,
        userId: interaction.user.id
    });
    return showStep(interaction, submission, submission.current_question, "reply");
}

async function answerButton(interaction, submissionId, questionIndex) {
    const submission = await getDraft(interaction, submissionId, questionIndex);
    const form = {
        name: submission.form_name,
        questions_json: submission.questions_json
    };
    const modal = FormManager.buildAnswerModal(form, submission, questionIndex);
    return interaction.showModal(new ModalBuilder()
        .setCustomId(modal.customId)
        .setTitle(modal.title)
        .addComponents(...modal.components));
}

async function saveAndContinue(interaction, submission, index, answer, mode) {
    const questions = FormManager.getQuestions(submission);
    const normalized = FormManager.validateAnswer(questions[index], answer);
    const saved = await FormRepository.saveAnswer(interaction.guildId, submission.id, index, normalized);
    if (!saved) throw new Error("Esta etapa já foi respondida. Continue pelo formulário mais recente.");
    const nextSubmission = await FormRepository.getSubmission(interaction.guildId, submission.id);
    return showStep(interaction, nextSubmission, index + 1, mode);
}

async function skip(interaction, submissionId, questionIndex) {
    const submission = await getDraft(interaction, submissionId, questionIndex);
    const question = FormManager.getQuestions(submission)[questionIndex];
    if (question.required) throw new Error("Esta pergunta é obrigatória.");
    return saveAndContinue(interaction, submission, questionIndex,
        question.type === "multiple" ? [] : "", "update");
}

async function back(interaction, submissionId, displayedIndex) {
    const submission = await getDraft(interaction, submissionId);
    if (submission.current_question !== displayedIndex || displayedIndex < 1) {
        throw new Error("Não há uma etapa anterior disponível.");
    }
    const previous = displayedIndex - 1;
    const moved = await FormRepository.setCurrentQuestion(
        interaction.guildId,
        submission.id,
        displayedIndex,
        previous
    );
    if (!moved) throw new Error("Esta etapa já foi atualizada. Continue pelo formulário mais recente.");
    return showStep(interaction, submission, previous, "update");
}

async function publishSubmission(interaction, submissionId) {
    const guildId = getGuildId(interaction);
    const submission = await getDraft(interaction, submissionId);
    const form = await FormRepository.getById(guildId, submission.form_id);
    if (!form) {
        return interaction.reply({
            content: "Este formulário não está mais disponível.",
            flags: MessageFlags.Ephemeral
        });
    }
    const questions = FormManager.getQuestions(submission);
    if (submission.current_question !== questions.length) {
        return interaction.reply({
            content: "Responda todas as etapas antes de enviar.",
            flags: MessageFlags.Ephemeral
        });
    }
    const submitted = await FormRepository.submitDraft(guildId, submission.id, questions.length);
    if (!submitted) {
        return interaction.reply({
            content: "Este formulário já foi enviado ou não está completo.",
            flags: MessageFlags.Ephemeral
        });
    }

    const updated = await FormRepository.getSubmission(guildId, submission.id);
    const channel = form.review_channel_id && interaction.guild.channels.cache.get(form.review_channel_id);
    if (!channel?.isTextBased?.() || channel.isThread?.()) {
        console.error(`[Formulários:${guildId}] Canal de revisão inválido para o formulário ${form.id}.`);
        return interaction.reply({
            content: "Suas respostas foram salvas, mas o canal de revisão não está disponível. Avise a equipe do servidor.",
            flags: MessageFlags.Ephemeral
        });
    }

    try {
        const message = await channel.send(FormManager.buildReviewMessage({
            ...form,
            name: submission.form_name,
            questions_json: submission.questions_json
        }, updated));
        await FormRepository.setReviewMessage(guildId, submission.id, channel.id, message.id);
    } catch (error) {
        console.error(`[Formulários:${guildId}] Falha ao publicar a resposta ${submission.id} na revisão:`, error);
        return interaction.reply({
            content: "Suas respostas foram salvas, mas não consegui avisar a equipe. Avise um administrador do servidor.",
            flags: MessageFlags.Ephemeral
        });
    }

    return interaction.reply({
        content: "✅ Formulário enviado. A equipe poderá revisar sua resposta.",
        flags: MessageFlags.Ephemeral
    });
}

async function cancel(interaction, submissionId) {
    const submission = await getDraft(interaction, submissionId);
    await FormRepository.deleteDraft(interaction.guildId, submission.id);
    return interaction.update({ content: "Preenchimento cancelado.", components: [], embeds: [] });
}

async function reviewAction(interaction, submissionId, status) {
    const submission = await FormRepository.getSubmission(getGuildId(interaction), submissionId);
    if (!submission || submission.status === "draft") {
        return interaction.reply({ content: "Resposta não encontrada.", flags: MessageFlags.Ephemeral });
    }
    if (!FormManager.canReview(interaction.member, submission)) {
        return interaction.reply({ content: "Você não tem permissão para revisar esta resposta.", flags: MessageFlags.Ephemeral });
    }
    if (!Object.hasOwn(FormManager.STATUSES, status)) {
        return interaction.reply({ content: "Status de revisão inválido.", flags: MessageFlags.Ephemeral });
    }
    const changed = await FormRepository.setStatus(interaction.guildId, submissionId, status, interaction.user.id);
    if (!changed) {
        return interaction.reply({ content: "Não consegui atualizar o status desta resposta.", flags: MessageFlags.Ephemeral });
    }
    const updated = await FormRepository.getSubmission(interaction.guildId, submissionId);
    return interaction.update(FormManager.buildReviewMessage({
        name: updated.form_name,
        questions_json: updated.questions_json,
        review_role_id: updated.review_role_id
    }, updated));
}

async function showDetails(interaction, submissionId) {
    const submission = await FormRepository.getSubmission(getGuildId(interaction), submissionId);
    if (!submission || !FormManager.canReview(interaction.member, submission)) {
        return interaction.reply({ content: "Você não tem permissão para ver esta resposta.", flags: MessageFlags.Ephemeral });
    }
    const questions = FormManager.getQuestions(submission);
    const answers = JSON.parse(submission.answers_json || "{}");
    const notes = await FormRepository.listNotes(interaction.guildId, submissionId);
    const content = [
        `Formulário: ${submission.form_name}`,
        `Resposta: #${submission.id}`,
        `Membro: ${submission.user_id}`,
        `Status: ${FormManager.STATUSES[submission.status] || submission.status}`,
        "",
        ...questions.flatMap((question, index) => [
            `${index + 1}. ${question.title}`,
            FormManager.answerText(question, answers[String(index)]),
            ""
        ]),
        "Notas da equipe:",
        ...(notes.length ? notes.map(note => `[${note.created_at}] ${note.author_id}: ${note.note}`) : ["Nenhuma"])
    ].join("\n");
    return interaction.reply({
        files: [new AttachmentBuilder(Buffer.from(content, "utf8"), {
            name: `formulario-${submission.id}.txt`
        })],
        flags: MessageFlags.Ephemeral
    });
}

async function addNoteButton(interaction, submissionId) {
    const submission = await FormRepository.getSubmission(getGuildId(interaction), submissionId);
    if (!submission || !FormManager.canReview(interaction.member, submission)) {
        return interaction.reply({ content: "Você não tem permissão para adicionar notas.", flags: MessageFlags.Ephemeral });
    }
    const input = new TextInputBuilder()
        .setCustomId("note")
        .setLabel("Nota interna para a equipe")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(1000);
    const modal = new ModalBuilder()
        .setCustomId(`forms:note:${submissionId}`)
        .setTitle(`Nota da resposta #${submissionId}`)
        .addComponents(new ActionRowBuilder().addComponents(input));
    return interaction.showModal(modal);
}

async function addNoteModal(interaction, submissionId) {
    const submission = await FormRepository.getSubmission(getGuildId(interaction), submissionId);
    if (!submission || !FormManager.canReview(interaction.member, submission)) {
        return interaction.reply({ content: "Você não tem permissão para adicionar notas.", flags: MessageFlags.Ephemeral });
    }
    const note = interaction.fields.getTextInputValue("note").trim();
    if (!note) {
        return interaction.reply({ content: "A nota não pode ficar vazia.", flags: MessageFlags.Ephemeral });
    }
    await FormRepository.addNote(interaction.guildId, submissionId, interaction.user.id, note);
    return interaction.reply({
        content: `Nota salva na resposta #${submissionId}.`,
        flags: MessageFlags.Ephemeral
    });
}

async function handleButton(interaction) {
    const parts = interaction.customId.split(":");
    const action = parts[1];
    const id = parseId(parts[2]);
    if (action === "start") return start(interaction, id);
    if (action === "answer") return answerButton(interaction, id, Number(parts[3]));
    if (action === "skip") return skip(interaction, id, Number(parts[3]));
    if (action === "back") return back(interaction, id, Number(parts[3]));
    if (action === "submit") return publishSubmission(interaction, id);
    if (action === "cancel") return cancel(interaction, id);
    if (action === "review") return reviewAction(interaction, id, parts[3]);
    if (action === "details") return showDetails(interaction, id);
    if (action === "note") return addNoteButton(interaction, id);
}

async function handleSelect(interaction) {
    const parts = interaction.customId.split(":");
    if (parts[1] !== "pick") return;
    const submissionId = parseId(parts[2]);
    const questionIndex = Number(parts[3]);
    if (!Number.isInteger(questionIndex) || questionIndex < 0) throw new Error("Pergunta inválida.");
    const submission = await getDraft(interaction, submissionId, questionIndex);
    return saveAndContinue(interaction, submission, questionIndex, interaction.values, "update");
}

async function handleModal(interaction) {
    const parts = interaction.customId.split(":");
    const action = parts[1];
    const id = parseId(parts[2]);
    if (action === "note") return addNoteModal(interaction, id);
    if (action !== "answer") return;

    const questionIndex = Number(parts[3]);
    if (!Number.isInteger(questionIndex) || questionIndex < 0) throw new Error("Pergunta inválida.");
    const submission = await getDraft(interaction, id, questionIndex);
    return saveAndContinue(interaction, submission, questionIndex,
        interaction.fields.getTextInputValue("answer"), "reply");
}

module.exports = { handleButton, handleSelect, handleModal };
