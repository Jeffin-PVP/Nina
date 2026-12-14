const crypto = require("node:crypto");
const {
    AttachmentBuilder,
    PermissionFlagsBits
} = require("discord.js");
const { loadImage } = require("@napi-rs/canvas");

const SESSION_TTL_MS = 15 * 60 * 1000;
const MAX_SESSIONS = 5000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 4096;
const MAX_IMAGE_PIXELS = 4 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const sessions = new Map();

class CanvasError extends Error {
    constructor(message, statusCode = 400) {
        super(message);
        this.statusCode = statusCode;
    }
}

function cleanupExpiredSessions() {
    const now = Date.now();

    for (const [token, session] of sessions) {
        if (now >= session.expiresAt) sessions.delete(token);
    }
}

const cleanupTimer = setInterval(cleanupExpiredSessions, 60 * 1000);
cleanupTimer.unref?.();

async function validatePng(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 24) {
        throw new CanvasError("O arquivo enviado não é um PNG válido.");
    }

    if (buffer.length > MAX_IMAGE_BYTES) {
        throw new CanvasError("A imagem excede o limite de 8 MB.", 413);
    }

    if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE) || buffer.toString("ascii", 12, 16) !== "IHDR") {
        throw new CanvasError("O arquivo enviado não é um PNG válido.");
    }

    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);

    if (
        width < 1 ||
        height < 1 ||
        width > MAX_IMAGE_DIMENSION ||
        height > MAX_IMAGE_DIMENSION ||
        width * height > MAX_IMAGE_PIXELS
    ) {
        throw new CanvasError("A imagem pode ter até 4096 px por lado e 4 megapixels no total.");
    }

    try {
        const image = await loadImage(buffer);
        if (image.width !== width || image.height !== height) {
            throw new CanvasError("O arquivo enviado não é um PNG válido.");
        }
    } catch (error) {
        if (error instanceof CanvasError) throw error;
        throw new CanvasError("O arquivo enviado não é um PNG válido.");
    }
}

function createSession({ guildId, channelId }) {
    cleanupExpiredSessions();

    if (sessions.size >= MAX_SESSIONS) {
        throw new CanvasError("O editor está ocupado. Tente novamente em alguns minutos.", 503);
    }

    const token = crypto.randomBytes(32).toString("base64url");
    sessions.set(token, {
        guildId,
        channelId,
        expiresAt: Date.now() + SESSION_TTL_MS,
        processing: false
    });

    return token;
}

async function publish(token, buffer, client) {
    await validatePng(buffer);

    const session = sessions.get(token);

    if (!session || Date.now() >= session.expiresAt) {
        if (session) sessions.delete(token);
        throw new CanvasError("Este link expirou ou já foi usado. Abra o comando /canvas novamente.", 410);
    }

    if (session.processing) {
        throw new CanvasError("O envio já está sendo processado.", 409);
    }

    session.processing = true;

    try {
        const channel = await client.channels.fetch(session.channelId);

        if (
            !channel ||
            channel.guildId !== session.guildId ||
            !channel.isTextBased() ||
            typeof channel.send !== "function"
        ) {
            throw new CanvasError("O canal escolhido não está mais disponível.", 404);
        }

        const permissions = channel.permissionsFor(client.user);
        const requiredPermissions = [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.AttachFiles
        ];

        if (!permissions?.has(requiredPermissions)) {
            throw new CanvasError("A Nina precisa de permissões para ver o canal, enviar mensagens e anexar arquivos.", 403);
        }

        const message = await channel.send({
            files: [
                new AttachmentBuilder(buffer, { name: "canvas.png" })
            ],
            allowedMentions: { parse: [] }
        });

        sessions.delete(token);
        return message;
    } catch (error) {
        session.processing = false;
        throw error;
    }
}

module.exports = {
    createSession,
    publish,
    validatePng,
    SESSION_TTL_MS,
    MAX_IMAGE_BYTES
};
