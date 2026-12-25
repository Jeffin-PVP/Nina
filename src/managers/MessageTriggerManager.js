const { PermissionFlagsBits } = require("discord.js");

const MessageTriggerRepository = require("../database/repositories/MessageTriggerRepository");
const WarningRepository = require("../database/repositories/WarningRepository");
const LogManager = require("./LogManager");
const LogTypes = require("./LogTypes");

const MATCH_MODES = {
    any: "Qualquer mensagem",
    contains: "Contém texto",
    exact: "Texto exato",
    starts_with: "Começa com",
    ends_with: "Termina com"
};
const ACTIONS = {
    react: "Reagir à mensagem",
    reply: "Responder no canal",
    delete: "Apagar mensagem",
    warn: "Advertir membro",
    timeout: "Aplicar timeout",
    kick: "Expulsar membro",
    ban: "Banir membro",
    role_add: "Adicionar cargo",
    role_remove: "Remover cargo"
};
const MAX_RULES_PER_GUILD = 100;
const MAX_WINDOW_SECONDS = 86400;
const HISTORY_RETENTION_MS = 2 * MAX_WINDOW_SECONDS * 1000;

const cleanupTimer = setInterval(() => {
    MessageTriggerRepository.cleanup(Date.now() - HISTORY_RETENTION_MS)
        .catch(error => console.error("[Gatilhos] Falha ao limpar histórico:", error));
}, 6 * 60 * 60 * 1000);
cleanupTimer.unref?.();

function parseJsonList(value) {
    try {
        const parsed = JSON.parse(value || "[]");
        return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch (error) {
        throw new Error(`A configuração de listas do gatilho está corrompida: ${error.message}`);
    }
}

function uniqueIds(values = []) {
    if (typeof values === "string") values = parseJsonList(values);
    if (!Array.isArray(values)) throw new Error("Os filtros de usuário, cargo e canal precisam ser listas.");
    return [...new Set(values.map(value => String(value).trim()).filter(Boolean))];
}

function normalizeScheduleDays(days = []) {
    if (!Array.isArray(days)) throw new Error("Selecione dias da semana válidos.");
    const result = [...new Set(days.map(Number))];
    if (result.some(day => !Number.isInteger(day) || day < 0 || day > 6)) {
        throw new Error("Os dias da semana devem ser números de 0 (domingo) a 6 (sábado).");
    }
    return result.sort((a, b) => a - b);
}

function validTime(value) {
    return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function normalizeTrigger(input) {
    const name = String(input.name || "").trim();
    const matchMode = String(input.match_mode || "contains");
    const matchText = String(input.match_text || "").trim();
    const action = String(input.action || "");
    const rawActionValue = String(input.action_value || "").trim();
    const actionValue = ["react", "reply", "timeout", "role_add", "role_remove"].includes(action)
        ? rawActionValue
        : "";
    const countThreshold = Number(input.count_threshold ?? 1);
    const windowSeconds = Number(input.window_seconds ?? 600);
    const timezone = String(input.timezone || "America/Sao_Paulo").trim();
    const scheduleDays = normalizeScheduleDays(
        typeof input.schedule_days === "string"
            ? parseJsonList(input.schedule_days)
            : input.schedule_days || input.schedule_days_json || []
    );
    const scheduleStart = input.schedule_start || null;
    const scheduleEnd = input.schedule_end || null;

    if (name.length < 2 || name.length > 80) throw new Error("O nome do gatilho deve ter de 2 a 80 caracteres.");
    if (!Object.hasOwn(MATCH_MODES, matchMode)) throw new Error("Tipo de correspondência inválido.");
    if (matchMode !== "any" && (!matchText || matchText.length > 200)) {
        throw new Error("Informe um texto de 1 a 200 caracteres para este tipo de correspondência.");
    }
    if (matchMode === "any" && matchText) throw new Error("Não informe texto quando o gatilho corresponder a qualquer mensagem.");
    if (!Object.hasOwn(ACTIONS, action)) throw new Error("Ação do gatilho inválida.");
    if (!Number.isInteger(countThreshold) || countThreshold < 1 || countThreshold > 100) {
        throw new Error("A quantidade deve ficar entre 1 e 100 mensagens.");
    }
    if (!Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > MAX_WINDOW_SECONDS) {
        throw new Error("A janela deve ficar entre 1 segundo e 24 horas.");
    }
    if ((scheduleStart && !scheduleEnd) || (!scheduleStart && scheduleEnd) ||
        (scheduleStart && (!validTime(scheduleStart) || !validTime(scheduleEnd)))) {
        throw new Error("Informe início e fim no formato HH:MM ou deixe ambos vazios.");
    }
    try {
        new Intl.DateTimeFormat("pt-BR", { timeZone: timezone }).format(new Date());
    } catch {
        throw new Error("Fuso horário inválido. Use uma zona IANA, como America/Sao_Paulo.");
    }

    if (["react", "reply"].includes(action) && !actionValue) {
        throw new Error("Informe o emoji ou o texto da resposta para esta ação.");
    }
    if (actionValue.length > 1800) throw new Error("O valor da ação aceita até 1800 caracteres.");
    if (action === "timeout") {
        const minutes = Number(actionValue);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 40320) {
            throw new Error("O timeout deve durar de 1 a 40320 minutos.");
        }
    }
    if (["role_add", "role_remove"].includes(action) && !/^\d{17,20}$/.test(actionValue)) {
        throw new Error("Informe o ID válido do cargo para a ação.");
    }

    return {
        name,
        enabled: input.enabled === false || input.enabled === 0 ? 0 : 1,
        match_mode: matchMode,
        match_text: matchText,
        role_ids: uniqueIds(input.role_ids ?? input.role_ids_json),
        channel_ids: uniqueIds(input.channel_ids ?? input.channel_ids_json),
        user_ids: uniqueIds(input.user_ids ?? input.user_ids_json),
        count_threshold: countThreshold,
        window_seconds: windowSeconds,
        schedule_days: scheduleDays,
        schedule_start: scheduleStart,
        schedule_end: scheduleEnd,
        timezone,
        action,
        action_value: actionValue
    };
}

function localScheduleParts(timestamp, timezone) {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
    }).formatToParts(new Date(timestamp));
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[values.weekday];
    return { weekday, minutes: Number(values.hour) * 60 + Number(values.minute) };
}

function isWithinSchedule(trigger, timestamp) {
    const days = normalizeScheduleDays(parseJsonList(trigger.schedule_days_json));
    if (!days.length && !trigger.schedule_start && !trigger.schedule_end) return true;

    const current = localScheduleParts(timestamp, trigger.timezone);
    const activeDays = days.length ? days : [0, 1, 2, 3, 4, 5, 6];
    if (!trigger.schedule_start || !trigger.schedule_end) return activeDays.includes(current.weekday);

    const start = Number(trigger.schedule_start.slice(0, 2)) * 60 + Number(trigger.schedule_start.slice(3));
    const end = Number(trigger.schedule_end.slice(0, 2)) * 60 + Number(trigger.schedule_end.slice(3));
    if (start === end) return activeDays.includes(current.weekday);
    if (start < end) return activeDays.includes(current.weekday) && current.minutes >= start && current.minutes < end;

    const previousDay = (current.weekday + 6) % 7;
    return (activeDays.includes(current.weekday) && current.minutes >= start) ||
        (activeDays.includes(previousDay) && current.minutes < end);
}

function matchesMessage(trigger, message, timestamp) {
    const channels = parseJsonList(trigger.channel_ids_json);
    if (channels.length && !channels.includes(message.channelId)) return false;
    const roles = parseJsonList(trigger.role_ids_json);
    if (roles.length && !roles.some(roleId => message.member?.roles?.cache?.has(roleId))) return false;
    const users = parseJsonList(trigger.user_ids_json);
    if (users.length && !users.includes(message.author.id)) return false;
    if (!isWithinSchedule(trigger, timestamp)) return false;

    const content = String(message.content || "").toLocaleLowerCase();
    const needle = String(trigger.match_text || "").toLocaleLowerCase();
    switch (trigger.match_mode) {
        case "any": return true;
        case "contains": return content.includes(needle);
        case "exact": return content === needle;
        case "starts_with": return content.startsWith(needle);
        case "ends_with": return content.endsWith(needle);
        default: return false;
    }
}

function protectedFromModeration(message) {
    const member = message.member;
    return !member ||
        member.id === message.guild.ownerId ||
        member.permissions.has(PermissionFlagsBits.Administrator) ||
        member.permissions.has(PermissionFlagsBits.ManageGuild);
}

function renderReply(template, message) {
    return String(template)
        .replaceAll("{user}", message.author.username)
        .replaceAll("{displayName}", message.member?.displayName || message.author.username)
        .replaceAll("{channel}", message.channel?.name || "canal");
}

async function applyAction(message, trigger) {
    const reason = `Gatilho #${trigger.id} (${trigger.name})`;
    const member = message.member;
    const me = message.guild.members.me;

    switch (trigger.action) {
        case "react":
            await message.react(trigger.action_value);
            return { suppress: false, applied: true };
        case "reply":
            await message.channel.send({
                content: renderReply(trigger.action_value, message).slice(0, 2000),
                allowedMentions: { parse: [] }
            });
            return { suppress: false, applied: true };
        case "delete":
            await message.delete();
            return { suppress: true, applied: true };
        case "warn":
            if (protectedFromModeration(message)) return { suppress: false, applied: false };
            await WarningRepository.create({
                guildId: message.guild.id,
                userId: message.author.id,
                moderatorId: message.client.user.id,
                reason: `[${reason}]`
            });
            return { suppress: false, applied: true };
        case "timeout": {
            if (protectedFromModeration(message)) return { suppress: false, applied: false };
            if (!member.moderatable) throw new Error("A Nina não consegue aplicar timeout neste membro por causa da hierarquia.");
            await member.timeout(Number(trigger.action_value) * 60 * 1000, reason);
            return { suppress: true, applied: true };
        }
        case "kick":
            if (protectedFromModeration(message)) return { suppress: false, applied: false };
            if (!member.kickable) throw new Error("A Nina não consegue expulsar este membro por causa da hierarquia.");
            await member.kick(reason);
            return { suppress: true, applied: true };
        case "ban":
            if (protectedFromModeration(message)) return { suppress: false, applied: false };
            if (!member.bannable) throw new Error("A Nina não consegue banir este membro por causa da hierarquia ou permissões.");
            await message.guild.members.ban(message.author.id, { reason });
            return { suppress: true, applied: true };
        case "role_add":
        case "role_remove": {
            if (!member) throw new Error("Não consegui localizar o membro para alterar o cargo.");
            const role = message.guild.roles.cache.get(trigger.action_value);
            if (!role || role.managed || role.id === message.guild.id) {
                throw new Error("O cargo da ação não existe mais ou não pode ser atribuído.");
            }
            if (!member.manageable || !me?.permissions.has(PermissionFlagsBits.ManageRoles) ||
                !me.roles.highest || role.position >= me.roles.highest.position) {
                throw new Error("A Nina não consegue alterar este cargo por causa das permissões ou hierarquia.");
            }
            if (trigger.action === "role_add") await member.roles.add(role, reason);
            else await member.roles.remove(role, reason);
            return { suppress: false, applied: true };
        }
        default:
            throw new Error(`A ação "${trigger.action}" não é suportada.`);
    }
}

async function logTriggerAction(message, trigger) {
    await LogManager.send({
        type: LogTypes.AUTOMOD_ACTION,
        guild: message.guild,
        executor: { tag: "🤖 Gatilhos", username: "Gatilhos" },
        target: {
            id: message.author.id,
            username: message.author.username,
            displayName: message.member?.displayName
        },
        reason: `Gatilho #${trigger.id}: ${trigger.name} · ${trigger.action}`,
        extra: {
            channelId: message.channelId,
            actions: `${trigger.action} · ${trigger.count_threshold} mensagem(ns) em ${trigger.window_seconds}s`
        }
    });
}

async function handleMessage(message) {
    if (!message.guild || message.author.bot) return false;
    const triggers = await MessageTriggerRepository.listEnabled(message.guild.id);
    const timestamp = Number(message.createdTimestamp) || Date.now();
    let suppressFurtherHandling = false;

    for (const trigger of triggers) {
        if (!matchesMessage(trigger, message, timestamp)) continue;
        const count = await MessageTriggerRepository.recordMatch({
            guildId: message.guild.id,
            triggerId: trigger.id,
            userId: message.author.id,
            messageId: message.id,
            matchedAt: timestamp,
            windowSeconds: trigger.window_seconds,
            countThreshold: trigger.count_threshold
        });
        if (count < trigger.count_threshold) continue;

        const claimed = await MessageTriggerRepository.claimWindow({
            guildId: message.guild.id,
            triggerId: trigger.id,
            userId: message.author.id,
            firedAt: timestamp,
            windowSeconds: trigger.window_seconds
        });
        if (!claimed) continue;

        try {
            const result = await applyAction(message, trigger);
            suppressFurtherHandling = result.suppress || suppressFurtherHandling;
            if (result.applied) {
                await logTriggerAction(message, trigger).catch(error =>
                    console.error(`[Gatilhos:${message.guild.id}] Falha ao registrar ação do gatilho ${trigger.id}:`, error)
                );
            }
        } catch (error) {
            console.error(`[Gatilhos:${message.guild.id}] Falha no gatilho ${trigger.id}:`, error);
        }
    }

    return suppressFurtherHandling;
}

module.exports = {
    MATCH_MODES,
    ACTIONS,
    MAX_RULES_PER_GUILD,
    normalizeTrigger,
    matchesMessage,
    isWithinSchedule,
    handleMessage
};
