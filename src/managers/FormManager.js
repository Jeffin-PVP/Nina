const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    StringSelectMenuBuilder,
    TextInputBuilder,
    TextInputStyle
} = require("discord.js");

const FormRepository = require("../database/repositories/FormRepository");

const MAX_QUESTIONS = 10;
const MAX_CHOICES = 20;
const QUESTION_TYPES = {
    short: "Texto curto",
    paragraph: "Texto longo",
    single: "Escolha única",
    multiple: "Escolha múltipla",
    yesno: "Sim ou não"
};
const STATUSES = {
    pending: "Pendente",
    reviewing: "Em análise",
    approved: "Aprovada",
    rejected: "Recusada"
};
const STATUS_COLORS = {
    pending: 0xf0b232,
    reviewing: 0x5865f2,
    approved: 0x57f287,
    rejected: 0xed4245
};

function validateFormName(value) {
    const name = String(value || "").trim();
    if (name.length < 2 || name.length > 45) {
        throw new Error("O nome do formulário deve ter de 2 a 45 caracteres.");
    }
    return name;
}

function normalizeQuestion(question) {
    if (!question || typeof question !== "object") throw new Error("Pergunta inválida.");
    const title = String(question.title || "").trim();
    const type = String(question.type || "");
    if (!title || title.length > 45) throw new Error("A pergunta deve ter de 1 a 45 caracteres.");
    if (!Object.hasOwn(QUESTION_TYPES, type)) throw new Error("Tipo de pergunta inválido.");

    let choices = [];
    if (type === "yesno") {
        choices = ["Sim", "Não"];
    } else if (type === "single" || type === "multiple") {
        choices = Array.isArray(question.choices)
            ? question.choices.map(value => String(value).trim()).filter(Boolean)
            : [];
        if (choices.length < 2 || choices.length > MAX_CHOICES) {
            throw new Error(`Use de 2 a ${MAX_CHOICES} opções para esta pergunta.`);
        }
        if (choices.some(choice => choice.length > 100)) throw new Error("Cada opção aceita até 100 caracteres.");
        if (new Set(choices.map(choice => choice.toLocaleLowerCase())).size !== choices.length) {
            throw new Error("As opções não podem se repetir.");
        }
    }

    return {
        title,
        type,
        required: question.required !== false && question.required !== 0,
        choices
    };
}

function normalizeQuestions(questions) {
    if (!Array.isArray(questions) || questions.length > MAX_QUESTIONS) {
        throw new Error(`Um formulário pode ter até ${MAX_QUESTIONS} perguntas.`);
    }
    return questions.map(normalizeQuestion);
}

function parseChoices(value) {
    const choices = String(value || "").split(/\r?\n|\|/).map(choice => choice.trim()).filter(Boolean);
    if (choices.length < 2 || choices.length > MAX_CHOICES) {
        throw new Error(`Informe de 2 a ${MAX_CHOICES} opções, separadas por | ou por linha.`);
    }
    return choices;
}

function getQuestions(form) {
    let parsed;
    try {
        parsed = JSON.parse(form.questions_json || "[]");
    } catch (error) {
        throw new Error(`As perguntas do formulário ${form.id} estão corrompidas: ${error.message}`);
    }
    return normalizeQuestions(parsed);
}

function typeLabel(type) {
    return QUESTION_TYPES[type] || type;
}

function answerText(question, answer) {
    if (Array.isArray(answer)) return answer.join(", ");
    return String(answer ?? "").trim() || "—";
}

function buildPublicPanel(form) {
    const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(form.name)
        .setDescription(form.description || "Clique no botão para responder ao formulário.");

    const button = new ButtonBuilder()
        .setCustomId(`forms:start:${form.id}`)
        .setLabel("Preencher formulário")
        .setStyle(ButtonStyle.Primary);

    return { embeds: [embed], components: [new ActionRowBuilder().addComponents(button)] };
}

async function publishPanel({ guildId, form, channel, reviewChannel, reviewRoleId }) {
    const message = await channel.send(buildPublicPanel(form));
    try {
        const updated = await FormRepository.update(guildId, form.id, {
            published_channel_id: channel.id,
            panel_message_id: message.id,
            review_channel_id: reviewChannel.id,
            review_role_id: reviewRoleId || null,
            enabled: 1
        });
        if (!updated) throw new Error("O formulário não existe mais.");
        return updated;
    } catch (error) {
        try {
            await message.delete();
        } catch (cleanupError) {
            console.error(`[Formulários:${guildId}] Não consegui remover o painel publicado sem configuração:`, cleanupError);
        }
        throw error;
    }
}

function buildQuestionPrompt(form, submission, index) {
    const questions = getQuestions(form);
    if (index >= questions.length) return buildConfirmation(form, submission);
    const question = questions[index];
    const content = `### ${form.name} · Pergunta ${index + 1}/${questions.length}\n**${question.title}**` +
        (question.required ? "\n*Obrigatória*" : "\n*Opcional*");
    const rows = [];

    if (question.type === "short" || question.type === "paragraph") {
        const answerButton = new ButtonBuilder()
            .setCustomId(`forms:answer:${submission.id}:${index}`)
            .setLabel(question.type === "paragraph" ? "Escrever resposta" : "Responder")
            .setStyle(ButtonStyle.Primary);
        const buttons = [answerButton];
        if (index > 0) {
            buttons.push(new ButtonBuilder()
                .setCustomId(`forms:back:${submission.id}:${index}`)
                .setLabel("Voltar")
                .setStyle(ButtonStyle.Secondary));
        }
        if (!question.required) {
            buttons.push(new ButtonBuilder()
                .setCustomId(`forms:skip:${submission.id}:${index}`)
                .setLabel("Pular")
                .setStyle(ButtonStyle.Secondary));
        }
        rows.push(new ActionRowBuilder().addComponents(...buttons));
    } else {
        const select = new StringSelectMenuBuilder()
            .setCustomId(`forms:pick:${submission.id}:${index}`)
            .setPlaceholder(question.type === "multiple" ? "Escolha uma ou mais opções" : "Selecione uma opção")
            .addOptions(question.choices.map((label, choiceIndex) => ({
                label,
                value: String(choiceIndex)
            })));
        if (question.type === "multiple") {
            select.setMinValues(question.required ? 1 : 0).setMaxValues(question.choices.length);
        }
        rows.push(new ActionRowBuilder().addComponents(select));
        if (index > 0 || !question.required) {
            const buttons = [];
            if (index > 0) {
                buttons.push(new ButtonBuilder()
                    .setCustomId(`forms:back:${submission.id}:${index}`)
                    .setLabel("Voltar")
                    .setStyle(ButtonStyle.Secondary));
            }
            if (!question.required) {
                buttons.push(new ButtonBuilder()
                    .setCustomId(`forms:skip:${submission.id}:${index}`)
                    .setLabel("Pular")
                    .setStyle(ButtonStyle.Secondary));
            }
            rows.push(new ActionRowBuilder().addComponents(...buttons));
        }
    }

    return { content, components: rows };
}

function buildAnswerModal(form, submission, index) {
    const question = getQuestions(form)[index];
    if (!question || !["short", "paragraph"].includes(question.type)) {
        throw new Error("Esta pergunta não recebe resposta em texto.");
    }
    const input = new TextInputBuilder()
        .setCustomId("answer")
        .setLabel(question.title)
        .setRequired(question.required)
        .setMaxLength(question.type === "short" ? 200 : 2000)
        .setStyle(question.type === "paragraph" ? TextInputStyle.Paragraph : TextInputStyle.Short);
    if (!question.required) input.setRequired(false);

    return {
        title: form.name.slice(0, 45),
        customId: `forms:answer:${submission.id}:${index}`,
        components: [new ActionRowBuilder().addComponents(input)]
    };
}

function buildConfirmation(form, submission) {
    const questions = getQuestions(form);
    const answers = JSON.parse(submission.answers_json || "{}");
    const summary = questions.map((question, index) =>
        `**${index + 1}. ${question.title}**\n${answerText(question, answers[String(index)]).slice(0, 100)}`
    ).join("\n\n");
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`forms:submit:${submission.id}`)
            .setLabel("Enviar respostas")
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId(`forms:back:${submission.id}:${questions.length}`)
            .setLabel("Revisar respostas")
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`forms:cancel:${submission.id}`)
            .setLabel("Cancelar")
            .setStyle(ButtonStyle.Danger)
    );
    return {
        content: `### Revisão · ${form.name}\n${summary}`,
        components: [row]
    };
}

function validateAnswer(question, answer) {
    if (question.type === "short" || question.type === "paragraph") {
        const value = String(answer ?? "").trim();
        const max = question.type === "short" ? 200 : 2000;
        if (question.required && !value) throw new Error("Esta pergunta é obrigatória.");
        if (value.length > max) throw new Error(`A resposta aceita até ${max} caracteres.`);
        return value;
    }

    if (!question.required && (answer === "" || (Array.isArray(answer) && answer.length === 0))) {
        return question.type === "multiple" ? [] : "";
    }

    const choices = question.choices;
    const values = Array.isArray(answer) ? answer : [answer];
    const indices = values.map(value => Number(value));
    if (indices.some(index => !Number.isInteger(index) || index < 0 || index >= choices.length)) {
        throw new Error("A opção selecionada não é válida.");
    }
    if (question.type !== "multiple" && indices.length > 1) throw new Error("Selecione apenas uma opção.");
    if (question.required && indices.length === 0) throw new Error("Esta pergunta é obrigatória.");
    return [...new Set(indices)].map(index => choices[index]);
}

function buildReviewMessage(form, submission) {
    const questions = getQuestions(form);
    const answers = JSON.parse(submission.answers_json || "{}");
    const embed = new EmbedBuilder()
        .setColor(STATUS_COLORS[submission.status] || STATUS_COLORS.pending)
        .setTitle(`Resposta #${submission.id} · ${form.name}`)
        .setDescription(`Enviada por <@${submission.user_id}> · **${STATUSES[submission.status] || submission.status}**`);

    for (const [index, question] of questions.entries()) {
        embed.addFields({
            name: `${index + 1}. ${question.title}`,
            value: answerText(question, answers[String(index)]).slice(0, 500)
        });
    }

    const statusRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`forms:review:${submission.id}:reviewing`)
            .setLabel("Em análise")
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId(`forms:review:${submission.id}:approved`)
            .setLabel("Aprovar")
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId(`forms:review:${submission.id}:rejected`)
            .setLabel("Recusar")
            .setStyle(ButtonStyle.Danger)
    );
    const actionRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`forms:details:${submission.id}`)
            .setLabel("Ver respostas completas")
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`forms:note:${submission.id}`)
            .setLabel("Adicionar nota")
            .setStyle(ButtonStyle.Secondary)
    );
    return {
        content: submission.review_role_id ? `<@&${submission.review_role_id}>` : "",
        allowedMentions: { roles: submission.review_role_id ? [submission.review_role_id] : [] },
        embeds: [embed],
        components: [statusRow, actionRow]
    };
}

function canReview(member, form) {
    const permissions = member?.permissions;
    if (permissions?.has?.("ManageGuild") || permissions?.has?.("ManageMessages") || permissions?.has?.("Administrator")) {
        return true;
    }
    if (!form.review_role_id) return false;
    if (member?.roles?.cache?.has) return member.roles.cache.has(form.review_role_id);
    return Array.isArray(member?.roles) && member.roles.includes(form.review_role_id);
}

async function syncReviewMessage(client, guildId, submissionId) {
    const submission = await FormRepository.getSubmission(guildId, submissionId);
    if (!submission?.review_channel_id || !submission.review_message_id) return false;
    const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId);
    const channel = guild.channels.cache.get(submission.review_channel_id) ||
        await guild.channels.fetch(submission.review_channel_id);
    if (!channel?.messages) throw new Error("O canal de revisão do formulário não está disponível.");
    const message = await channel.messages.fetch(submission.review_message_id);
    await message.edit(buildReviewMessage({
        name: submission.form_name,
        questions_json: submission.questions_json,
        review_role_id: submission.review_role_id
    }, submission));
    return true;
}

module.exports = {
    MAX_QUESTIONS,
    MAX_CHOICES,
    QUESTION_TYPES,
    STATUSES,
    validateFormName,
    normalizeQuestion,
    normalizeQuestions,
    parseChoices,
    getQuestions,
    typeLabel,
    answerText,
    buildPublicPanel,
    publishPanel,
    buildQuestionPrompt,
    buildAnswerModal,
    buildReviewMessage,
    validateAnswer,
    canReview,
    syncReviewMessage
};
