const express = require("express");
const CanvasManager = require("../managers/CanvasManager");

const router = express.Router();

module.exports = client => {
    router.post(
        "/publish",
        express.raw({ type: "image/png", limit: CanvasManager.MAX_IMAGE_BYTES }),
        async (req, res) => {
            const authorization = req.get("Authorization") || "";
            const match = authorization.match(/^Bearer ([A-Za-z0-9_-]{43})$/);

            if (!match) {
                return res.status(401).json({ error: "Link do editor inválido ou expirado." });
            }

            if (!Buffer.isBuffer(req.body)) {
                return res.status(415).json({ error: "Envie a imagem no formato PNG." });
            }

            try {
                const message = await CanvasManager.publish(match[1], req.body, client);
                return res.json({ ok: true, messageId: message.id });
            } catch (error) {
                if (error.statusCode) {
                    return res.status(error.statusCode).json({ error: error.message });
                }

                console.error("[Canvas] Falha ao publicar a imagem:", error);
                return res.status(502).json({ error: "Não consegui publicar a imagem. Verifique as permissões do canal e tente novamente." });
            }
        }
    );

    router.use((error, req, res, next) => {
        if (error.type === "entity.too.large") {
            return res.status(413).json({ error: "A imagem excede o limite de 8 MB." });
        }

        console.error("[Canvas] Erro ao receber a imagem:", error);
        return res.status(400).json({ error: "Não consegui receber a imagem. Envie um PNG válido de até 8 MB." });
    });

    return router;
};
