const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    MessageFlags,
    StringSelectMenuBuilder,
    TextDisplayBuilder
} = require("discord.js");

const ui = require("../utils/ui");
const { e, component } = require("../utils/emojis");

const DEFAULT_OPTIONS = [{ label: "Suporte geral", description: "Fale com a equipe de suporte." }];
const MAX_OPTIONS = 25;

function parseOptions(raw) {
    const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length < 1 || lines.length > MAX_OPTIONS) {
        throw new Error(`Informe de 1 a ${MAX_OPTIONS} opções, uma por linha.`);
    }

    const labels = new Set();
    return lines.map((line, index) => {
        const [rawLabel, ...descriptionParts] = line.split("|");
        const label = rawLabel.trim();
        const description = descriptionParts.join("|").trim();

        if (!label || label.length > 100) {
            throw new Error(`O rótulo da opção ${index + 1} deve ter de 1 a 100 caracteres.`);
        }
        if (description.length > 100) {
            throw new Error(`A descrição da opção ${index + 1} deve ter no máximo 100 caracteres.`);
        }
        const normalizedLabel = label.toLowerCase();
        if (labels.has(normalizedLabel)) {
            throw new Error(`O rótulo "${label}" aparece mais de uma vez.`);
        }
        labels.add(normalizedLabel);
        return { label, description };
    });
}

function buildPanel({ title, description, format, trigger, options, thumbnail, source }) {
    const row = new ActionRowBuilder();
    if (trigger === "menu") {
        const menu = new StringSelectMenuBuilder()
            .setCustomId("ticket_open_select")
            .setPlaceholder("Escolha o motivo do contato")
            .addOptions(options.map(option => ({
                label: option.label,
                value: option.label,
                ...(option.description ? { description: option.description } : {})
            })));
        row.addComponents(menu);
    } else {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId("ticket_open")
                .setLabel("Abrir Ticket")
                .setEmoji(component("ticket"))
                .setStyle(ButtonStyle.Primary)
        );
    }

    if (format === "v2") {
        const details = trigger === "menu"
            ? "\n\nSelecione uma opção abaixo para abrir seu ticket."
            : "\n\nClique no botão abaixo para abrir um ticket com a equipe.";
        const container = new ContainerBuilder()
            .setAccentColor(ui.COLORS.info)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(`## ${e("ticket")} ${title}\n${description}${details}`)
            )
            .addActionRowComponents(row);
        return {
            components: [container],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] }
        };
    }

    const embed = ui.panel({
        color: ui.COLORS.info,
        emoji: "ticket",
        title,
        description,
        thumbnail,
        source
    });
    return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

module.exports = { DEFAULT_OPTIONS, MAX_OPTIONS, parseOptions, buildPanel };
