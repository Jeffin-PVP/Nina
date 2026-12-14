(() => {
    const canvas = document.getElementById("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    const status = document.getElementById("status");
    const publishButton = document.getElementById("publishButton");
    const imageInput = document.getElementById("imageInput");
    const jsFileInput = document.getElementById("jsFileInput");
    const jsImportDialog = document.getElementById("jsImportDialog");
    const jsImportForm = document.getElementById("jsImportForm");
    const jsFileName = document.getElementById("jsFileName");
    const colorInput = document.getElementById("colorInput");
    const brushSize = document.getElementById("brushSize");
    const brushValue = document.getElementById("brushValue");
    const textInput = document.getElementById("textInput");
    const fontSize = document.getElementById("fontSize");
    const undoButton = document.getElementById("undoButton");
    const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
    const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;
    const MAX_SOURCE_IMAGE_PIXELS = 32 * 1024 * 1024;
    const MAX_IMAGE_PIXELS = 4 * 1024 * 1024;
    const MAX_JS_BYTES = 64 * 1024;
    const MAX_TEXT_CHARS = 64 * 1024;
    const MAX_IMAGE_DIMENSION = 4096;
    const MAX_HISTORY = 3;
    const history = [];
    let activeTool = "draw";
    let drawing = false;
    let token = "";
    let importedJavaScript = "";

    function setStatus(message, kind = "") {
        status.textContent = message;
        status.className = `status ${kind}`.trim();
    }

    function saveHistory() {
        history.push({
            image: canvas.toDataURL("image/png"),
            width: canvas.width,
            height: canvas.height
        });
        if (history.length > MAX_HISTORY) history.shift();
        undoButton.disabled = history.length === 0;
    }

    function fillWhite() {
        context.save();
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.restore();
    }

    function coordinates(event) {
        const bounds = canvas.getBoundingClientRect();
        return {
            x: (event.clientX - bounds.left) * canvas.width / bounds.width,
            y: (event.clientY - bounds.top) * canvas.height / bounds.height
        };
    }

    function loadImageFile(file) {
        if (!file || !file.type.startsWith("image/")) {
            setStatus("Escolha um arquivo de imagem válido.", "error");
            return;
        }

        if (file.size > MAX_SOURCE_IMAGE_BYTES) {
            setStatus("A imagem importada precisa ter no máximo 25 MB.", "error");
            return;
        }

        const image = new Image();
        const objectUrl = URL.createObjectURL(file);

        image.onload = () => {
            URL.revokeObjectURL(objectUrl);
            if (image.width * image.height > MAX_SOURCE_IMAGE_PIXELS) {
                setStatus("A imagem importada pode ter até 32 megapixels. Ela será ajustada ao tamanho atual do canvas.", "error");
                return;
            }

            saveHistory();
            const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
            const width = image.width * scale;
            const height = image.height * scale;
            fillWhite();
            context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
            setStatus("Imagem importada.");
        };

        image.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            setStatus("Não consegui abrir esse arquivo de imagem.", "error");
        };

        image.src = objectUrl;
    }

    function loadClipboardImage(item) {
        const file = item.getAsFile();
        if (file) loadImageFile(file);
    }

    function readToken() {
        const value = window.location.hash.slice(1);
        if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return "";

        window.history.replaceState(null, "", window.location.pathname);
        return value;
    }

    function setDimensions(width, height) {
        if (
            !Number.isInteger(width) ||
            !Number.isInteger(height) ||
            width < 1 ||
            height < 1 ||
            width > MAX_IMAGE_DIMENSION ||
            height > MAX_IMAGE_DIMENSION ||
            width * height > MAX_IMAGE_PIXELS
        ) {
            setStatus("Use dimensões de até 4096 px e no máximo 4 megapixels.", "error");
            return;
        }

        canvas.width = width;
        canvas.height = height;
        fillWhite();
        history.length = 0;
        undoButton.disabled = true;
        setStatus("Tamanho do canvas atualizado.");
    }

    function wrapText(text, maxWidth, size) {
        context.font = `600 ${size}px system-ui, sans-serif`;
        const lines = [];

        for (const paragraph of text.split(/\r?\n/)) {
            if (!paragraph) {
                lines.push("");
                continue;
            }

            let line = "";
            for (const word of paragraph.split(/\s+/)) {
                const candidate = line ? `${line} ${word}` : word;
                if (line && context.measureText(candidate).width > maxWidth) {
                    lines.push(line);
                    line = word;
                } else {
                    line = candidate;
                }
            }
            lines.push(line);
        }

        return lines;
    }

    function insertText(text, x, y, size, { save = true, autoFit = false } = {}) {
        const maxWidth = Math.max(1, canvas.width - x - 40);
        let renderSize = size;
        let lines;
        let lineHeight;
        let maxLines;
        let historySaved = false;

        while (true) {
            lineHeight = renderSize * 1.2;
            lines = wrapText(text, maxWidth, renderSize);
            maxLines = Math.floor((canvas.height - y - 20) / lineHeight);
            if (lines.length <= maxLines || !autoFit || renderSize <= 8) break;
            renderSize--;
        }

        if (lines.length > maxLines && autoFit) {
            const requiredHeight = y + Math.ceil(lines.length * lineHeight) + 20;

            if (
                requiredHeight <= MAX_IMAGE_DIMENSION &&
                canvas.width * requiredHeight <= MAX_IMAGE_PIXELS
            ) {
                if (save) {
                    saveHistory();
                    historySaved = true;
                }

                const previousCanvas = document.createElement("canvas");
                previousCanvas.width = canvas.width;
                previousCanvas.height = canvas.height;
                previousCanvas.getContext("2d").drawImage(canvas, 0, 0);

                canvas.height = requiredHeight;
                context.drawImage(previousCanvas, 0, 0);
                document.getElementById("heightInput").value = String(requiredHeight);
                maxLines = Math.floor((canvas.height - y - 20) / lineHeight);
            }
        }

        if (lines.length > maxLines || renderSize < 8) {
            setStatus("O texto é grande demais para caber no canvas com esse tamanho de fonte.", "error");
            return false;
        }

        if (save && !historySaved) saveHistory();
        context.fillStyle = colorInput.value;
        context.font = `600 ${renderSize}px system-ui, sans-serif`;
        context.textBaseline = "top";
        lines.forEach((line, index) => {
            context.fillText(line, x, y + index * lineHeight, maxWidth);
        });
        return true;
    }

    function renderJavaScript(source) {
        const frame = document.createElement("iframe");
        frame.style.position = "fixed";
        frame.style.width = "1px";
        frame.style.height = "1px";
        frame.style.opacity = "0";
        frame.style.pointerEvents = "none";
        frame.style.left = "-10px";
        frame.style.top = "0";
        frame.setAttribute("sandbox", "allow-scripts");
        frame.srcdoc = `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; img-src data: blob:; style-src 'unsafe-inline'; connect-src 'none'; worker-src 'none'; child-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'">
<canvas id="canvas"></canvas>
<script>
window.addEventListener("message", async event => {
    if (event.source !== parent || event.data?.type !== "render-canvas") return;
    const canvas = document.getElementById("canvas");
    canvas.width = event.data.width;
    canvas.height = event.data.height;
    const ctx = canvas.getContext("2d");
    window.canvas = canvas;
    window.ctx = ctx;
    window.context = ctx;
    try {
        const draw = new Function("canvas", "ctx", "context", '"use strict";\\n{\\n' + event.data.code + '\\n}');
        await draw(canvas, ctx, ctx);
        canvas.toBlob(blob => {
            parent.postMessage({ type: "rendered-canvas", id: event.data.id, blob }, "*");
        }, "image/png");
    } catch (error) {
        parent.postMessage({ type: "canvas-error", id: event.data.id, message: String(error?.message || error).slice(0, 200) }, "*");
    }
});
</script>`;

        return new Promise((resolve, reject) => {
            const id = Array.from(crypto.getRandomValues(new Uint8Array(16)))
                .map(byte => byte.toString(16).padStart(2, "0"))
                .join("");

            const cleanup = () => {
                clearTimeout(timeout);
                window.removeEventListener("message", onMessage);
                frame.remove();
            };

            const onMessage = event => {
                if (event.source !== frame.contentWindow || event.data?.id !== id) return;

                if (event.data.type === "canvas-error") {
                    cleanup();
                    reject(new Error(`Não consegui executar o arquivo: ${event.data.message}`));
                    return;
                }

                if (event.data.type !== "rendered-canvas") return;
                cleanup();

                if (!(event.data.blob instanceof Blob) || event.data.blob.type !== "image/png") {
                    reject(new Error("O arquivo não retornou uma imagem PNG válida."));
                    return;
                }

                resolve(event.data.blob);
            };

            const timeout = setTimeout(() => {
                cleanup();
                reject(new Error("A execução demorou demais. Revise o código e tente novamente."));
            }, 5000);

            window.addEventListener("message", onMessage);
            frame.addEventListener("load", () => {
                frame.contentWindow.postMessage({
                    type: "render-canvas",
                    id,
                    code: source,
                    width: canvas.width,
                    height: canvas.height
                }, "*");
            }, { once: true });
            document.body.appendChild(frame);
        });
    }

    document.querySelectorAll("[data-tool]").forEach(button => {
        button.addEventListener("click", () => {
            activeTool = button.dataset.tool;
            document.querySelectorAll("[data-tool]").forEach(toolButton => {
                const active = toolButton === button;
                toolButton.classList.toggle("active", active);
                toolButton.setAttribute("aria-pressed", String(active));
            });
        });
    });

    brushSize.addEventListener("input", () => {
        brushValue.value = `${brushSize.value} px`;
    });

    canvas.addEventListener("pointerdown", event => {
        const point = coordinates(event);

        if (activeTool === "text") {
            const text = textInput.value.trim();
            if (!text) {
                setStatus("Digite o texto antes de clicar no canvas.", "error");
                return;
            }

            const size = Math.min(180, Math.max(8, Number(fontSize.value) || 42));
            if (insertText(text, point.x, point.y, size, { autoFit: true })) {
                setStatus("Texto adicionado.");
            }
            return;
        }

        saveHistory();
        drawing = true;
        canvas.setPointerCapture(event.pointerId);
        context.beginPath();
        context.moveTo(point.x, point.y);
    });

    canvas.addEventListener("pointermove", event => {
        if (!drawing) return;

        const point = coordinates(event);
        context.strokeStyle = colorInput.value;
        context.lineWidth = Number(brushSize.value);
        context.lineCap = "round";
        context.lineJoin = "round";
        context.lineTo(point.x, point.y);
        context.stroke();
    });

    function stopDrawing() {
        drawing = false;
        context.closePath();
    }

    canvas.addEventListener("pointerup", stopDrawing);
    canvas.addEventListener("pointercancel", stopDrawing);

    document.getElementById("importButton").addEventListener("click", () => imageInput.click());
    imageInput.addEventListener("change", () => {
        loadImageFile(imageInput.files[0]);
        imageInput.value = "";
    });

    document.getElementById("importJsButton").addEventListener("click", () => jsFileInput.click());
    jsFileInput.addEventListener("change", async () => {
        const file = jsFileInput.files[0];
        jsFileInput.value = "";
        if (!file) return;

        if (!file.name.toLowerCase().endsWith(".js")) {
            setStatus("Escolha um arquivo com extensão .js.", "error");
            return;
        }
        if (file.size > MAX_JS_BYTES) {
            setStatus("O arquivo .js pode ter no máximo 64 KB.", "error");
            return;
        }

        try {
            importedJavaScript = await file.text();
            if (new Blob([importedJavaScript]).size > MAX_JS_BYTES) {
                throw new Error("O arquivo .js pode ter no máximo 64 KB.");
            }
            jsFileName.textContent = file.name;
            jsImportForm.querySelector('input[value="render"]').checked = true;
            jsImportDialog.showModal();
        } catch (error) {
            setStatus(error.message || "Não consegui ler o arquivo .js.", "error");
        }
    });

    document.getElementById("cancelJsImport").addEventListener("click", () => {
        jsImportDialog.close();
        importedJavaScript = "";
    });

    jsImportForm.addEventListener("submit", async event => {
        event.preventDefault();
        const mode = new FormData(jsImportForm).get("jsImportMode");
        const source = importedJavaScript;
        jsImportDialog.close();
        importedJavaScript = "";

        if (!source) return;

        if (mode === "text") {
            if (source.length > MAX_TEXT_CHARS) {
                setStatus("Para inserir como texto, o arquivo pode ter no máximo 64 KB de caracteres.", "error");
                return;
            }

            if (insertText(source, 40, 40, Math.min(24, Number(fontSize.value) || 20), { autoFit: true })) {
                setStatus("Código inserido no canvas como texto.");
            }
            return;
        }

        try {
            setStatus("Executando o desenho em ambiente isolado...");
            const blob = await renderJavaScript(source);
            if (blob.size > MAX_IMAGE_BYTES) {
                throw new Error("A imagem gerada excede o limite de 8 MB.");
            }
            loadImageFile(new File([blob], "canvas-importado.png", { type: "image/png" }));
        } catch (error) {
            setStatus(error.message || "Não consegui executar o arquivo .js.", "error");
        }
    });

    document.getElementById("pasteButton").addEventListener("click", async () => {
        if (!navigator.clipboard?.read) {
            setStatus("Use Ctrl+V (ou ⌘+V) para colar uma imagem copiada.", "error");
            return;
        }

        try {
            const items = await navigator.clipboard.read();
            const imageItem = items.find(item => item.types.some(type => type.startsWith("image/")));
            if (!imageItem) {
                setStatus("Não encontrei uma imagem na área de transferência.", "error");
                return;
            }

            const type = imageItem.types.find(value => value.startsWith("image/"));
            const blob = await imageItem.getType(type);
            loadImageFile(new File([blob], "imagem-colada.png", { type }));
        } catch {
            setStatus("Não consegui acessar a área de transferência. Tente colar com Ctrl+V.", "error");
        }
    });

    document.addEventListener("paste", event => {
        const image = [...(event.clipboardData?.items || [])]
            .find(item => item.type.startsWith("image/"));
        if (image) loadClipboardImage(image);
    });

    undoButton.addEventListener("click", () => {
        const previous = history.pop();
        if (!previous) return;

        const image = new Image();
        image.onload = () => {
            canvas.width = previous.width;
            canvas.height = previous.height;
            document.getElementById("widthInput").value = String(previous.width);
            document.getElementById("heightInput").value = String(previous.height);
            fillWhite();
            context.drawImage(image, 0, 0);
            undoButton.disabled = history.length === 0;
        };
        image.src = previous.image;
    });

    document.getElementById("clearButton").addEventListener("click", () => {
        saveHistory();
        fillWhite();
        setStatus("Canvas limpo.");
    });

    document.getElementById("resizeButton").addEventListener("click", () => {
        const width = Number(document.getElementById("widthInput").value);
        const height = Number(document.getElementById("heightInput").value);
        setDimensions(width, height);
    });

    publishButton.addEventListener("click", async () => {
        if (!token) {
            setStatus("Link de edição inválido. Abra novamente o comando /canvas no Discord.", "error");
            return;
        }

        publishButton.disabled = true;
        setStatus("Preparando a imagem...");

        try {
            const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
            if (!blob) throw new Error("Não consegui gerar a imagem.");
            if (blob.size > MAX_IMAGE_BYTES) throw new Error("A imagem final excede o limite de 8 MB.");

            setStatus("Enviando para o Discord...");
            const response = await fetch("/api/canvas/publish", {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${token}`,
                    "Content-Type": "image/png"
                },
                body: blob,
                credentials: "same-origin"
            });

            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Não consegui publicar a imagem.");

            token = "";
            publishButton.textContent = "Imagem publicada";
            setStatus("Imagem publicada no canal escolhido!", "success");
        } catch (error) {
            setStatus(error.message || "Falha ao publicar a imagem.", "error");
            publishButton.disabled = false;
        }
    });

    fillWhite();
    token = readToken();
    if (!token) {
        publishButton.disabled = true;
        setStatus("Abra este editor pelo botão enviado pelo comando /canvas no Discord.", "error");
    }
})();
