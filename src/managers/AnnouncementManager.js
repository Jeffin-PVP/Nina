const { ChannelType, PermissionFlagsBits } = require("discord.js");
const AnnouncementRepository = require("../database/repositories/AnnouncementRepository");

const RECURRENCES = {
    once: 0,
    daily: 24 * 60 * 60 * 1000,
    weekly: 7 * 24 * 60 * 60 * 1000
};
const POLL_INTERVAL_MS = 15_000;
const STALE_SEND_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

let timer = null;
let running = false;

function parseScheduledAt(value, now = Date.now()) {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/i.exec(value.trim());
    if (!match) {
        throw new Error("Use ISO 8601 com fuso, por exemplo `2026-12-20T14:30-03:00`.");
    }

    const [, year, month, day, hour, minute, second = "0", fraction = "", zone] = match;
    const dateParts = [year, month, day, hour, minute, second].map(Number);
    const [y, mo, d, h, min, sec] = dateParts;
    const check = new Date(Date.UTC(y, mo - 1, d, h, min, sec));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 ||
        check.getUTCDate() !== d || h > 23 || min > 59 || sec > 59) {
        throw new Error("A data e a hora informadas não existem.");
    }

    if (zone.toUpperCase() !== "Z") {
        const [offsetHour, offsetMinute] = zone.slice(1).split(":").map(Number);
        if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) {
            throw new Error("O fuso horário informado é inválido.");
        }
    }

    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) throw new Error("Não consegui interpretar essa data e hora.");
    if (timestamp <= now + 30_000) throw new Error("Agende para pelo menos 30 segundos no futuro.");
    if (timestamp > now + 366 * 24 * 60 * 60 * 1000) throw new Error("O agendamento pode ser feito com até um ano de antecedência.");
    return timestamp;
}

function nextScheduledAt(scheduledAt, recurrence, now = Date.now()) {
    const interval = RECURRENCES[recurrence];
    if (!interval) return null;
    const intervalsToAdvance = Math.max(1, Math.floor((now - scheduledAt) / interval) + 1);
    return scheduledAt + intervalsToAdvance * interval;
}

function channelProblem(channel, guild) {
    if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
        return "Escolha um canal de texto ou de anúncios deste servidor.";
    }
    const permissions = channel.permissionsFor(guild.members.me);
    if (!permissions?.has(PermissionFlagsBits.ViewChannel) || !permissions.has(PermissionFlagsBits.SendMessages)) {
        return "Preciso de **Ver canal** e **Enviar mensagens** no canal escolhido.";
    }
    return null;
}

async function deliver(client, row, now) {
    const guild = client.guilds.cache.get(row.guild_id);
    if (!guild) {
        await AnnouncementRepository.markFailed(row.id, "O servidor não está mais acessível para a Nina.", now);
        return;
    }

    let channel;
    try {
        channel = await guild.channels.fetch(row.channel_id);
    } catch (error) {
        if ([10003, 50001, 50013].includes(error.code)) {
            await AnnouncementRepository.markFailed(row.id, "O canal foi removido ou a Nina perdeu acesso/permissões.", now);
            return;
        }
        return retryOrFail(row, error, now);
    }

    const problem = channelProblem(channel, guild);
    if (problem) {
        await AnnouncementRepository.markFailed(row.id, problem, now);
        return;
    }

    try {
        const message = await channel.send({
            content: row.content,
            allowedMentions: { parse: [] }
        });
        await AnnouncementRepository.markSent(row.id, {
            messageId: message.id,
            nextScheduledAt: nextScheduledAt(row.scheduled_at, row.recurrence, now),
            now
        });
    } catch (error) {
        if ([10003, 50001, 50013, 50035].includes(error.code)) {
            await AnnouncementRepository.markFailed(row.id, error.message, now);
            return;
        }
        await retryOrFail(row, error, now);
    }
}

async function retryOrFail(row, error, now) {
    const attempts = row.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
        await AnnouncementRepository.markFailed(row.id, error.message || error, now);
        console.error(`[Anúncios] Agendamento #${row.id} falhou após ${attempts} tentativas:`, error);
        return;
    }
    const delay = Math.min(60_000 * (2 ** attempts), 60 * 60_000);
    await AnnouncementRepository.retry(row.id, error.message || error, {
        scheduledAt: now + delay,
        attempts,
        now
    });
    console.error(`[Anúncios] Falha temporária no agendamento #${row.id}; nova tentativa em ${delay / 60_000} min:`, error);
}

async function tick(client) {
    if (running) return;
    running = true;
    try {
        const now = Date.now();
        await AnnouncementRepository.recoverStaleSending(now - STALE_SEND_MS);
        const due = await AnnouncementRepository.getDue(now);
        for (const { id } of due) {
            const claimed = await AnnouncementRepository.claim(id, Date.now());
            if (claimed) await deliver(client, claimed, Date.now());
        }
    } finally {
        running = false;
    }
}

function start(client) {
    if (timer) return;
    const run = () => tick(client).catch(error => console.error("[Anúncios] Erro no agendador:", error));
    run();
    timer = setInterval(run, POLL_INTERVAL_MS);
    timer.unref?.();
}

module.exports = {
    RECURRENCES,
    parseScheduledAt,
    nextScheduledAt,
    channelProblem,
    start,
    tick
};
