const { randomBytes } = require("node:crypto");
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    SlashCommandBuilder
} = require("discord.js");
const EconomyRepository = require("../../database/repositories/EconomyRepository");
const ui = require("../../utils/ui");
const { MIN_BET, MAX_BET, isValidBet, battleOutcome } = require("../../utils/gambling");

const CHOICES = ["pedra", "papel", "tesoura"];
const LABELS = { pedra: "🪨 Pedra", papel: "📄 Papel", tesoura: "✂️ Tesoura" };
const GAME_TIMEOUT = 90_000;

function buttons(prefix, choices) {
    return new ActionRowBuilder().addComponents(choices.map(choice =>
        new ButtonBuilder()
            .setCustomId(`${prefix}:${choice}`)
            .setLabel(LABELS[choice])
            .setStyle(ButtonStyle.Primary)
    ));
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("battle")
        .setDescription("Desafie alguém para pedra, papel e tesoura valendo Níqueis.")
        .addUserOption(option => option
            .setName("oponente")
            .setDescription("Quem você quer desafiar.")
            .setRequired(true))
        .addIntegerOption(option => option
            .setName("aposta")
            .setDescription("Aposta de cada pessoa.")
            .setRequired(true)
            .setMinValue(MIN_BET)
            .setMaxValue(MAX_BET)),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: "A batalha só pode ser jogada em um servidor.", ephemeral: true });
        }
        const opponent = interaction.options.getUser("oponente");
        const bet = interaction.options.getInteger("aposta");
        const challenger = interaction.user;
        const guildId = interaction.guildId;
        if (opponent.bot || opponent.id === challenger.id) {
            return interaction.reply({ embeds: [ui.error("Escolha outra pessoa, que não seja bot.", "Oponente inválido", interaction)], ephemeral: true });
        }
        if (!isValidBet(bet)) {
            return interaction.reply({ embeds: [ui.error("A aposta precisa ser um valor inteiro válido.", "Aposta inválida", interaction)], ephemeral: true });
        }

        await interaction.deferReply();
        const stake = await EconomyRepository.applyGameWalletDelta(
            challenger.id, -bet, "BATTLE_BET", `Aposta inicial de batalha: ${bet} Níqueis`
        );
        if (!stake.success) {
            return interaction.editReply({ embeds: [ui.error("Seu saldo não cobre essa aposta.", "Saldo insuficiente", interaction)] });
        }

        const key = randomBytes(5).toString("hex");
        const acceptId = `battle:${key}:accept`;
        const rejectId = `battle:${key}:reject`;
        const cancelId = `battle:${key}:cancel`;
        let message;
        try {
            message = await interaction.editReply({
                embeds: [ui.titled(
                    ui.COLORS.game, "gamepad", "Desafio de pedra, papel e tesoura",
                    `${challenger} desafiou ${opponent}!\n\n` +
                    `Cada pessoa aposta ${ui.money(bet)}; quem vencer recebe ${ui.money(bet * 2)}.\n` +
                    `A aposta de ${challenger} já está reservada. ${opponent}, aceite em até 90 segundos.`,
                    interaction
                )],
                components: [new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(acceptId).setLabel("Aceitar").setStyle(ButtonStyle.Success),
                    new ButtonBuilder().setCustomId(rejectId).setLabel("Recusar").setStyle(ButtonStyle.Secondary),
                    new ButtonBuilder().setCustomId(cancelId).setLabel("Cancelar desafio").setStyle(ButtonStyle.Danger)
                )]
            });
        } catch (error) {
            await refundFailedGameStart(challenger.id, bet, "BATTLE", error);
            return;
        }

        let phase = "offer";
        let closed = false;
        let busy = false;
        let collector;

        const refund = async (userId, description) => {
            const result = await EconomyRepository.applyGameWalletDelta(
                userId, bet, "BATTLE_REFUND", description
            );
            if (!result.success) throw new Error(`Não foi possível devolver a aposta de ${userId}.`);
        };

        const showOfferEnd = async text => {
            if (closed) return;
            closed = true;
            collector?.stop("closed");
            try {
                await refund(challenger.id, "Desafio cancelado; aposta devolvida");
            } catch (error) {
                console.error("[Battle] Falha ao devolver aposta:", error);
                await message.edit({ content: "O desafio foi encerrado, mas não foi possível devolver a aposta. Avise a equipe.", components: [] }).catch(() => {});
                return;
            }
            await message.edit({ content: text, embeds: [], components: [] }).catch(error => {
                console.error("[Battle] Falha ao atualizar desafio encerrado:", error);
            });
        };

        const startChoices = async () => {
            const rivalStake = await EconomyRepository.applyGameWalletDelta(
                opponent.id, -bet, "BATTLE_BET", `Aposta aceita contra ${challenger.id}`
            );
            if (!rivalStake.success) {
                await refund(challenger.id, "Desafio recusado: saldo insuficiente do oponente");
                closed = true;
                collector.stop("closed");
                return message.edit({
                    content: `${opponent} não tem saldo suficiente. A aposta de ${challenger} foi devolvida.`,
                    components: []
                });
            }

            phase = "play";
            try {
                await message.edit({
                    embeds: [ui.titled(
                        ui.COLORS.game, "gamepad", "Escolham suas jogadas",
                        `${challenger} e ${opponent}, escolham pedra, papel ou tesoura.\n` +
                        `Aposta de cada pessoa: ${ui.money(bet)}.`,
                        interaction
                    )],
                    components: [buttons(`battle:${key}:pick`, CHOICES)]
                });
            } catch (error) {
                closed = true;
                console.error("[Battle] Falha ao abrir seleção:", error);
                try {
                    const refund = await EconomyRepository.settleBattle(challenger.id, opponent.id, bet, true);
                    if (!refund.success) throw new Error("Não foi possível devolver as apostas.");
                    await message.edit({
                        embeds: [ui.error("A interface da partida falhou. As duas apostas foram devolvidas.", "Batalha cancelada", interaction)],
                        components: []
                    });
                } catch (refundError) {
                    console.error("[Battle] Falha ao devolver apostas após erro de interface:", refundError);
                    await message.edit({ content: "A partida falhou e as apostas não puderam ser devolvidas. Avise a equipe.", components: [] }).catch(() => {});
                }
                return;
            }

            const picks = new Map();
            collector = message.createMessageComponentCollector({ time: GAME_TIMEOUT });
            collector.on("collect", async choiceButton => {
                if (![challenger.id, opponent.id].includes(choiceButton.user.id)) {
                    return choiceButton.reply({ content: "Só as pessoas desta batalha podem escolher.", ephemeral: true });
                }
                if (busy || closed) {
                    return choiceButton.reply({ content: "Aguarde a jogada atual terminar.", ephemeral: true });
                }
                const choice = choiceButton.customId.split(":").pop();
                if (!CHOICES.includes(choice)) return;
                if (picks.has(choiceButton.user.id)) {
                    return choiceButton.reply({ content: "Você já escolheu sua jogada.", ephemeral: true });
                }

                busy = true;
                let stakesSettled = false;
                try {
                    await choiceButton.deferUpdate();
                    picks.set(choiceButton.user.id, choice);
                    if (picks.size < 2) {
                        const selected = choiceButton.user.id === challenger.id ? challenger : opponent;
                        return await message.edit({
                            embeds: [ui.titled(
                                ui.COLORS.game, "clock", "Jogada registrada",
                                `${selected} já escolheu. Falta a outra pessoa.`,
                                interaction
                            )]
                        });
                    }

                    closed = true;
                    collector.stop("settled");
                    const result = battleOutcome(picks.get(challenger.id), picks.get(opponent.id));
                    const settlement = await EconomyRepository.settleBattle(
                        result === "first" ? challenger.id : opponent.id,
                        result === "first" ? opponent.id : challenger.id,
                        bet,
                        result === "draw"
                    );
                    if (!settlement.success) {
                        const refund = await EconomyRepository.settleBattle(challenger.id, opponent.id, bet, true);
                        if (!refund.success) throw new Error("Não foi possível devolver as apostas após o limite de prêmio.");
                        stakesSettled = refund.success;
                        return message.edit({
                            embeds: [ui.error("O prêmio excederia o limite seguro do saldo; as duas apostas foram devolvidas.", "Batalha cancelada", interaction)],
                            components: []
                        });
                    }
                    stakesSettled = true;
                    const winner = result === "first" ? challenger : result === "second" ? opponent : null;
                    const title = result === "draw" ? "Empate!" : `${winner.username} venceu!`;
                    await message.edit({
                        embeds: [ui.titled(
                            result === "draw" ? ui.COLORS.warn : ui.COLORS.success,
                            result === "draw" ? "gamepad" : "trophy",
                            title,
                            `${challenger}: **${LABELS[picks.get(challenger.id)]}**\n` +
                            `${opponent}: **${LABELS[picks.get(opponent.id)]}**\n\n` +
                            (winner ? `${winner} recebeu ${ui.money(settlement.payout)}.` : "As duas apostas foram devolvidas."),
                            interaction
                        )],
                        components: []
                    });
                } catch (error) {
                    console.error("[Battle] Falha ao resolver partida:", error);
                    closed = true;
                    collector.stop("error");
                    if (!stakesSettled) {
                        try {
                            await EconomyRepository.settleBattle(challenger.id, opponent.id, bet, true);
                            stakesSettled = true;
                        } catch (refundError) {
                            console.error("[Battle] Falha ao devolver apostas após erro:", refundError);
                        }
                    }
                    await message.edit({
                        embeds: [ui.error(
                            stakesSettled
                                ? "A partida foi interrompida e as apostas foram devolvidas."
                                : "Não foi possível concluir nem devolver as apostas. Avise a equipe para conferir os saldos.",
                            "Erro na batalha",
                            interaction
                        )],
                        components: []
                    });
                } finally {
                    busy = false;
                }
            });

            const refundExpiredGame = async () => {
                if (closed) return;
                if (busy) {
                    setTimeout(() => refundExpiredGame().catch(error => {
                        console.error("[Battle] Falha ao processar expiração:", error);
                    }), 100).unref?.();
                    return;
                }
                closed = true;
                try {
                    const refund = await EconomyRepository.settleBattle(challenger.id, opponent.id, bet, true);
                    if (!refund.success) throw new Error("Não foi possível devolver as duas apostas.");
                    await message.edit({
                        embeds: [ui.titled(ui.COLORS.warn, "clock", "Batalha expirada", "Ninguém venceu. As duas apostas foram devolvidas.", interaction)],
                        components: []
                    });
                } catch (error) {
                    console.error("[Battle] Falha ao devolver apostas após expiração:", error);
                    await message.edit({ content: "A partida expirou, mas não foi possível devolver as apostas. Avise a equipe.", components: [] });
                }
            };
            collector.on("end", (_, reason) => {
                if (reason === "time") refundExpiredGame().catch(error => {
                    console.error("[Battle] Falha ao processar expiração:", error);
                });
            });
        };

        collector = message.createMessageComponentCollector({ time: GAME_TIMEOUT });
        collector.on("collect", async button => {
            if (button.customId === acceptId) {
                if (button.user.id !== opponent.id) {
                    return button.reply({ content: "Somente a pessoa desafiada pode aceitar.", ephemeral: true });
                }
                if (busy || closed) return button.reply({ content: "O desafio já está sendo processado.", ephemeral: true });
                busy = true;
                try {
                    await button.deferUpdate();
                    phase = "accepting";
                    collector.stop("accepted");
                    await startChoices();
                } catch (error) {
                    console.error("[Battle] Falha ao aceitar desafio:", error);
                    if (!closed) await showOfferEnd("Erro ao iniciar. A aposta do desafiante será devolvida.");
                } finally {
                    busy = false;
                }
                return;
            }
            if (button.customId === rejectId) {
                if (button.user.id !== opponent.id) {
                    return button.reply({ content: "Somente a pessoa desafiada pode recusar.", ephemeral: true });
                }
                if (busy || closed) return button.reply({ content: "O desafio já está sendo processado.", ephemeral: true });
                busy = true;
                try {
                    await button.deferUpdate();
                    await showOfferEnd(`${opponent} recusou. A aposta de ${challenger} foi devolvida.`);
                } finally {
                    busy = false;
                }
                return;
            }
            if (button.customId === cancelId) {
                if (button.user.id !== challenger.id) {
                    return button.reply({ content: "Somente quem criou o desafio pode cancelar.", ephemeral: true });
                }
                if (busy || closed) return button.reply({ content: "O desafio já está sendo processado.", ephemeral: true });
                busy = true;
                try {
                    await button.deferUpdate();
                    await showOfferEnd(`${challenger} cancelou o desafio. A aposta foi devolvida.`);
                } finally {
                    busy = false;
                }
                return;
            }
        });

        collector.on("end", async (_, reason) => {
            if (reason === "time" && phase === "offer" && !closed) {
                await showOfferEnd(`O desafio expirou. A aposta de ${challenger} foi devolvida.`);
            }
        });
    }
};
