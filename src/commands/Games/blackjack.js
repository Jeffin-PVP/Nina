const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    SlashCommandBuilder
} = require("discord.js");

const EconomyManager = require("../../managers/EconomyManager");
const ui = require("../../utils/ui");
const { createDeck, handValue } = require("../../utils/blackjack");

const MAX_BET = 1_000_000_000;
const GAME_TIMEOUT = 120_000;

function formatHand(hand) {
    return hand.map(card => `${card.rank}${card.suit}`).join("  ");
}

function actionRow(disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId("blackjack:hit")
            .setLabel("Pedir carta")
            .setStyle(ButtonStyle.Primary)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId("blackjack:stand")
            .setLabel("Parar")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled)
    );
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("blackjack")
        .setDescription("Jogue blackjack contra a Nina.")
        .addIntegerOption(option => option
            .setName("aposta")
            .setDescription("Quantidade de Níqueis para apostar.")
            .setRequired(true)
            .setMinValue(100)
            .setMaxValue(MAX_BET)),

    async execute(interaction) {
        const guildId = interaction.guildId;
        const userId = interaction.user.id;
        const bet = interaction.options.getInteger("aposta");
        const profile = await EconomyManager.getProfile(guildId, userId);

        if (profile.wallet < bet) {
            return interaction.reply({
                embeds: [ui.error(
                    `Você tem apenas ${ui.money(profile.wallet)} na carteira.`,
                    "Saldo insuficiente",
                    interaction
                )],
                ephemeral: true
            });
        }

        await interaction.deferReply();
        if (!await EconomyManager.removeMoney(guildId, userId, bet)) {
            return interaction.editReply({
                embeds: [ui.error("Seu saldo mudou e não cobre mais essa aposta.", "Saldo insuficiente", interaction)]
            });
        }

        const deck = createDeck();
        const player = [deck.pop(), deck.pop()];
        const dealer = [deck.pop(), deck.pop()];
        let finished = false;
        let busy = false;
        let collector;
        let message;

        const embed = (revealDealer = false, result = null) => {
            const dealerCards = revealDealer
                ? formatHand(dealer)
                : `${formatHand([dealer[0]])}  🂠`;
            const dealerScore = revealDealer ? ` (${handValue(dealer)})` : "";
            const resultText = result ? `\n\n${result}` : "";
            return ui.titled(
                result?.startsWith("Você venceu") || result?.startsWith("Blackjack") ? ui.COLORS.success
                    : result?.startsWith("Empate") ? ui.COLORS.warn
                        : result ? ui.COLORS.error : ui.COLORS.game,
                "gamepad",
                "Blackjack",
                `**Sua mão** · ${handValue(player)}\n${formatHand(player)}\n\n` +
                `**Mão da Nina**${dealerScore}\n${dealerCards}\n\n` +
                `Aposta: ${ui.money(bet)}${resultText}`,
                interaction
            );
        };

        const resolve = async (result, payout) => {
            if (finished) return;
            finished = true;
            collector?.stop("finished");
            try {
                if (payout > 0) await EconomyManager.addMoney(guildId, userId, payout);
                const balance = await EconomyManager.getProfile(guildId, userId);
                const outcome = payout === bet
                    ? `Empate! Sua aposta voltou: ${ui.money(payout)}.`
                    : result === "win"
                        ? `Você venceu! Recebeu ${ui.money(payout)}.`
                        : result === "natural"
                            ? `Blackjack! Você recebeu ${ui.money(payout)} (pagamento 3:2).`
                            : `Você perdeu ${ui.money(bet)}.`;
                const finalEmbed = embed(true, outcome)
                    .addFields({ name: "Saldo atual", value: ui.money(balance.wallet), inline: true });
                await message.edit({ embeds: [finalEmbed], components: [] });
            } catch (error) {
                console.error("[Blackjack] Falha ao liquidar partida:", error);
                await message.edit({
                    embeds: [ui.error(
                        "A partida terminou, mas não foi possível confirmar o pagamento. Avise a equipe com o horário desta partida.",
                        "Falha na liquidação",
                        interaction
                    )],
                    components: []
                });
            }
        };

        const playDealer = () => {
            while (handValue(dealer) < 17) dealer.push(deck.pop());
        };

        message = await interaction.editReply({
            embeds: [embed(false)],
            components: [actionRow()]
        });

        const playerNatural = player.length === 2 && handValue(player) === 21;
        const dealerNatural = dealer.length === 2 && handValue(dealer) === 21;
        if (playerNatural || dealerNatural) {
            if (playerNatural && dealerNatural) return resolve("push", bet);
            if (playerNatural) return resolve("natural", Math.floor(bet * 2.5));
            return resolve("loss", 0);
        }

        collector = message.createMessageComponentCollector({ time: GAME_TIMEOUT });
        collector.on("collect", async button => {
            if (button.user.id !== userId) {
                return button.reply({ content: "Essa partida pertence a outra pessoa.", ephemeral: true });
            }
            if (busy || finished) {
                return button.reply({ content: "Aguarde a jogada atual terminar.", ephemeral: true });
            }

            busy = true;
            try {
                await button.deferUpdate();
                if (button.customId === "blackjack:hit") {
                    player.push(deck.pop());
                    if (handValue(player) > 21) {
                        await resolve("loss", 0);
                    } else {
                        await message.edit({ embeds: [embed(false)], components: [actionRow()] });
                    }
                } else if (button.customId === "blackjack:stand") {
                    playDealer();
                    const playerTotal = handValue(player);
                    const dealerTotal = handValue(dealer);
                    if (dealerTotal > 21 || playerTotal > dealerTotal) await resolve("win", bet * 2);
                    else if (playerTotal === dealerTotal) await resolve("push", bet);
                    else await resolve("loss", 0);
                }
            } catch (error) {
                console.error("[Blackjack] Falha ao processar jogada:", error);
                if (!finished) {
                    finished = true;
                    collector.stop("error");
                    await message.edit({
                        embeds: [ui.error("Ocorreu um erro ao processar a partida. Confira seu saldo antes de jogar novamente.", "Erro no blackjack", interaction)],
                        components: []
                    });
                }
            } finally {
                busy = false;
            }
        });

        collector.on("end", async (_, reason) => {
            if (reason !== "time" || finished) return;
            playDealer();
            const playerTotal = handValue(player);
            const dealerTotal = handValue(dealer);
            if (playerTotal > 21) await resolve("loss", 0);
            else if (dealerTotal > 21 || playerTotal > dealerTotal) await resolve("win", bet * 2);
            else if (playerTotal === dealerTotal) await resolve("push", bet);
            else await resolve("loss", 0);
        });
    }
};
