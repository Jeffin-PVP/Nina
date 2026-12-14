const test = require("node:test");
const assert = require("node:assert/strict");

const SafeFetch = require("../src/utils/safeFetch");
const command = require("../src/commands/Utility/imagem");

function makeInteraction({ contentType = "image/png", size = 1024, targetChannel = null } = {}) {
    const sent = [];
    const channel = {
        id: "222222222222222222",
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        async send(payload) {
            sent.push(payload);
        }
    };

    return {
        sent,
        channel,
        deferred: false,
        options: {
            getAttachment(name, required) {
                assert.equal(name, "imagem");
                assert.equal(required, true);
                return {
                    contentType,
                    size,
                    name: "foto.png",
                    url: "https://cdn.discordapp.com/attachments/1/2/foto.png"
                };
            },
            getChannel() {
                return targetChannel;
            }
        },
        guild: {
            members: {
                async fetchMe() {
                    return { id: "999999999999999999" };
                }
            }
        },
        member: { id: "111111111111111111" },
        client: { user: { id: "999999999999999999" } },
        async deferReply() {
            this.deferred = true;
        },
        async editReply(payload) {
            this.replyPayload = payload;
            return payload;
        }
    };
}

test("registra /imagem com anexo obrigatório e canal opcional", () => {
    const data = command.data.toJSON();

    assert.equal(data.name, "imagem");
    assert.deepEqual(
        data.options.map(option => [option.name, option.required]),
        [["imagem", true], ["canal", false]]
    );
});

test("baixa e envia imagem válida ao canal escolhido", async () => {
    const interaction = makeInteraction();
    const originalFetchBuffer = SafeFetch.fetchBuffer;
    let download;

    SafeFetch.fetchBuffer = async (url, options) => {
        download = { url, options };
        return Buffer.from("imagem");
    };

    try {
        await command.execute(interaction);
    } finally {
        SafeFetch.fetchBuffer = originalFetchBuffer;
    }

    assert.equal(download.url, "https://cdn.discordapp.com/attachments/1/2/foto.png");
    assert.equal(download.options.maxBytes, 25 * 1024 * 1024);
    assert.equal(interaction.sent.length, 1);
    assert.equal(interaction.sent[0].files[0].name, "foto.png");
    assert.deepEqual(interaction.sent[0].allowedMentions, { parse: [] });
    assert.equal(interaction.deferred, true);
});

test("recusa anexos que não sejam imagens sem fazer download", async () => {
    const interaction = makeInteraction({ contentType: "application/pdf" });
    const originalFetchBuffer = SafeFetch.fetchBuffer;
    let downloaded = false;

    SafeFetch.fetchBuffer = async () => {
        downloaded = true;
        return Buffer.from("arquivo");
    };

    try {
        await command.execute(interaction);
    } finally {
        SafeFetch.fetchBuffer = originalFetchBuffer;
    }

    assert.equal(downloaded, false);
    assert.equal(interaction.sent.length, 0);
    assert.equal(interaction.replyPayload.embeds[0].data.title.includes("Arquivo não suportado"), true);
});
