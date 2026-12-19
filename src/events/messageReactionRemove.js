const { Events } = require("discord.js");
const LogManager = require("../managers/LogManager");
const LogTypes = require("../managers/LogTypes");
const reactionRoles = require("../interactions/autorole/reactionHandler");

module.exports = {
    name: Events.MessageReactionRemove,
    async execute(reaction, user) {
        if (!user.bot) {
            if (reaction.partial) await reaction.fetch();
            if (reaction.message.partial) await reaction.message.fetch();

            const message = reaction.message;
            if (message.guild) {
                await LogManager.send({
                    type: LogTypes.MESSAGE_REACTION_REMOVE,
                    guild: message.guild,
                    target: user,
                    channel: message.channel,
                    extra: {
                        emoji: reaction.emoji.toString(),
                        messageUrl: message.url,
                        messageContent: message.content
                    }
                });
            }
        }

        return reactionRoles.remove(reaction, user);
    }
};
