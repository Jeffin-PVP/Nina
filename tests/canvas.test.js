const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createCanvas } = require("@napi-rs/canvas");

const CanvasManager = require("../src/managers/CanvasManager");
const canvasRoutes = require("../src/api/canvasRoutes");

function pngHeader(width = 1200, height = 675) {
    const buffer = Buffer.alloc(24);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buffer);
    buffer.write("IHDR", 12, "ascii");
    buffer.writeUInt32BE(width, 16);
    buffer.writeUInt32BE(height, 20);
    return buffer;
}

function validPng() {
    return createCanvas(4, 4).toBuffer("image/png");
}

function fakeClient(channel) {
    return {
        user: { id: "999999999999999999" },
        channels: {
            async fetch(channelId) {
                assert.equal(channelId, channel.id);
                return channel;
            }
        }
    };
}

function fakeChannel({ guildId = "111111111111111111", canSend = true } = {}) {
    const messages = [];
    return {
        id: "222222222222222222",
        guildId,
        messages,
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => canSend }),
        async send(message) {
            messages.push(message);
            return { id: "333333333333333333" };
        }
    };
}

test("canvas aceita apenas PNGs dentro dos limites de tamanho", async () => {
    await assert.doesNotReject(() => CanvasManager.validatePng(validPng()));
    await assert.rejects(() => CanvasManager.validatePng(Buffer.from("not a png")), /PNG válido/);
    await assert.rejects(() => CanvasManager.validatePng(pngHeader(4097, 1)), /4096/);
    await assert.rejects(() => CanvasManager.validatePng(pngHeader(3000, 1500)), /4 megapixels/);
    await assert.rejects(
        () => CanvasManager.validatePng(Buffer.concat([pngHeader(), Buffer.alloc(CanvasManager.MAX_IMAGE_BYTES)])),
        /8 MB/
    );
});

test("canvas publica no canal da sessão e invalida o link após o envio", async () => {
    const channel = fakeChannel();
    const token = CanvasManager.createSession({
        guildId: channel.guildId,
        channelId: channel.id
    });

    const message = await CanvasManager.publish(token, validPng(), fakeClient(channel));

    assert.equal(message.id, "333333333333333333");
    assert.equal(channel.messages.length, 1);
    assert.equal(channel.messages[0].files[0].name, "canvas.png");
    await assert.rejects(
        () => CanvasManager.publish(token, validPng(), fakeClient(channel)),
        /expirou ou já foi usado/
    );
});

test("canvas mantém a sessão se as permissões do canal impedirem o envio", async () => {
    const channel = fakeChannel({ canSend: false });
    const token = CanvasManager.createSession({
        guildId: channel.guildId,
        channelId: channel.id
    });

    await assert.rejects(
        () => CanvasManager.publish(token, validPng(), fakeClient(channel)),
        /permissões/
    );
    assert.equal(channel.messages.length, 0);
});

test("a rota recebe o PNG binário e publica no canal autorizado", async () => {
    const channel = fakeChannel();
    const client = fakeClient(channel);
    const token = CanvasManager.createSession({
        guildId: channel.guildId,
        channelId: channel.id
    });
    const app = express();
    app.use(express.json({ limit: "100kb" }));
    app.use("/api/canvas", canvasRoutes(client));

    const server = app.listen(0, "127.0.0.1");

    try {
        await new Promise(resolve => server.once("listening", resolve));
        const { port } = server.address();
        const response = await fetch(`http://127.0.0.1:${port}/api/canvas/publish`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "image/png"
            },
            body: validPng()
        });

        assert.equal(response.status, 200);
        assert.equal((await response.json()).ok, true);
        assert.equal(channel.messages.length, 1);
    } finally {
        await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
    }
});
