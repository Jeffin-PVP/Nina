const { Events } = require("discord.js");

const LogManager = require("../managers/LogManager");
const LogTypes = require("../managers/LogTypes");
const SecurityManager = require("../managers/SecurityManager");

module.exports = {

    name: Events.MessageUpdate,

    async execute(oldMessage, newMessage) {

        if (!newMessage.guild) return;

        if (oldMessage.partial) await oldMessage.fetch();
        if (newMessage.partial) await newMessage.fetch();

        // TopicGuard também vale para mensagens editadas
        if (!newMessage.author?.bot && oldMessage.content !== newMessage.content) {
            const removida = await SecurityManager.handleEdit(newMessage).catch(error => {
                console.error("[Security Center] Erro ao verificar edição:", error);
                return false;
            });
            if (removida) return;
        }

        if (newMessage.author?.bot) return;

        const getAttachments = message => message.attachments.map(attachment => ({
            id: attachment.id,
            name: attachment.name,
            url: attachment.url
        })).sort((a, b) => a.id.localeCompare(b.id));
        const beforeAttachments = getAttachments(oldMessage);
        const afterAttachments = getAttachments(newMessage);
        const attachmentsChanged =
            JSON.stringify(beforeAttachments) !== JSON.stringify(afterAttachments);

        if (oldMessage.content === newMessage.content && !attachmentsChanged) return;

        await LogManager.send({
            type: LogTypes.MESSAGE_EDIT,
            guild: newMessage.guild,
            target: newMessage.author,
            channel: newMessage.channel,
            extra: {
                before: oldMessage.content,
                after: newMessage.content,
                url: newMessage.url,
                beforeAttachments,
                afterAttachments
            }
        });

    }

};
