const {
    ChannelType,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder
} = require("discord.js");

const TempChatRepository = require("../database/repositories/TempChatRepository");

function parseIds(value) {
    try {
        const parsed = JSON.parse(value || "[]");
        return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
        return [];
    }
}

class TempChatManager {
    static canManageChat(member, room, config, action) {
        if (!member || !room || !config) return false;
        if (member.id === room.owner_id) return !!config[`owner_${action}`];
        if (config.admin_manage && member.permissions?.has(PermissionFlagsBits.ManageGuild)) return true;
        if (config.manager_role_id && member.roles?.cache?.has(config.manager_role_id)) return true;
        return false;
    }

    static async configure(guild, values = {}) {
        const current = await TempChatRepository.get(guild.id);
        const next = { ...values };
        for (const key of ["enabled", "admin_manage", "owner_rename", "owner_lock", "owner_limit", "owner_invite", "owner_transfer", "owner_delete"]) {
            if (next[key] !== undefined) next[key] = next[key] ? 1 : 0;
        }
        for (const key of ["default_limit", "max_limit", "max_rooms_per_user", "max_rooms_per_guild", "min_duration", "max_duration", "default_duration", "empty_grace_minutes"]) {
            if (next[key] !== undefined) next[key] = Math.max(0, Number(next[key]) || 0);
        }
        if (next.default_limit !== undefined) next.default_limit = Math.min(next.default_limit, current.max_limit || 50);
        if (next.name_template !== undefined) next.name_template = String(next.name_template).slice(0, 90) || current.name_template;
        await TempChatRepository.set(guild.id, next);
        return TempChatRepository.get(guild.id);
    }

    static formatName(template, member) {
        return (template || "💬 {user}")
            .replaceAll("{user}", member.displayName)
            .replaceAll("{username}", member.user.username)
            .replace(/[\\/:*?"<>|]/g, "")
            .trim()
            .slice(0, 95) || `💬 ${member.user.username}`;
    }

    static isUserProhibited(member, config) {
        if (parseIds(config.prohibited_user_ids).includes(member.id)) return true;
        const prohibitedRoles = parseIds(config.prohibited_role_ids);
        return prohibitedRoles.some(roleId => member.roles.cache.has(roleId));
    }

    static async setup(guild, { categoryId = null, panelChannelId = null } = {}) {
        let config = await TempChatRepository.get(guild.id);
        let category = categoryId ? guild.channels.cache.get(categoryId) : null;
        if (!category) category = config.category_id ? guild.channels.cache.get(config.category_id) : null;
        if (!category) category = guild.channels.cache.find(channel =>
            channel.type === ChannelType.GuildCategory && channel.name === "💬 Chats Temporários"
        );
        if (!category) {
            category = await guild.channels.create({
                name: "💬 Chats Temporários",
                type: ChannelType.GuildCategory
            });
        }
        if (category.type !== ChannelType.GuildCategory) throw new Error("A categoria escolhida é inválida.");

        let panel = panelChannelId ? guild.channels.cache.get(panelChannelId) : null;
        if (!panel) panel = config.panel_channel_id ? guild.channels.cache.get(config.panel_channel_id) : null;
        if (!panel) panel = guild.channels.cache.find(channel =>
            channel.type === ChannelType.GuildText &&
            channel.name === "criar-chat" &&
            channel.parentId === category.id
        );
        if (!panel) {
            panel = await guild.channels.create({
                name: "criar-chat",
                type: ChannelType.GuildText,
                parent: category.id,
                permissionOverwrites: [
                    {
                        id: guild.roles.everyone.id,
                        allow: [PermissionFlagsBits.ViewChannel],
                        deny: [PermissionFlagsBits.SendMessages]
                    }
                ]
            });
        }

        await TempChatRepository.set(guild.id, {
            enabled: 1,
            category_id: category.id,
            panel_channel_id: panel.id
        });
        await this.postCreationPanel(panel);
        return { category, panel };
    }

    static creationRows() {
        return [new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId("tempchat:create")
                .setLabel("Criar chat temporário")
                .setEmoji("💬")
                .setStyle(ButtonStyle.Primary)
        )];
    }

    static async postCreationPanel(panel) {
        const embed = new EmbedBuilder()
            .setColor("#7C3AED")
            .setTitle("💬 Chats temporários")
            .setDescription("Use o botão abaixo para criar seu chat temporário. Os controles de gerenciamento aparecem neste painel.");
        const recent = await panel.messages.fetch({ limit: 10 }).catch(() => null);
        if (recent) {
            const old = recent.find(message => message.author.id === panel.client.user.id &&
                message.components.some(row => row.components.some(component => component.customId === "tempchat:create")));
            if (old) return old.edit({ embeds: [embed], components: [
                ...this.creationRows(),
                ...this.controlRows()
            ] }).catch(() => {});
        }
        return panel.send({
            embeds: [embed],
            components: [
                ...this.creationRows(),
                ...this.controlRows()
            ]
        });
    }

    static controlRows() {
        return [
            new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId("tempchat:lock").setLabel("Bloquear").setEmoji("🔒").setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId("tempchat:rename").setLabel("Renomear").setEmoji("✏️").setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId("tempchat:limit").setLabel("Limite").setEmoji("👥").setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId("tempchat:invite").setLabel("Convidar").setEmoji("➕").setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId("tempchat:delete").setLabel("Excluir").setEmoji("🗑️").setStyle(ButtonStyle.Danger)
            ),
            new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId("tempchat:transfer").setLabel("Transferir dono").setEmoji("👑").setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId("tempchat:ban").setLabel("Bloquear membro").setEmoji("⛔").setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId("tempchat:unban").setLabel("Desbloquear").setEmoji("🔓").setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId("tempchat:renew").setLabel("Renovar").setEmoji("🕒").setStyle(ButtonStyle.Secondary)
            )
        ];
    }

    static async postControlPanel(channel, owner) {
        // Mantido por compatibilidade; o controle do usuário é publicado no canal painel.
        const room = await TempChatRepository.getRoom(channel.id);
        const expires = room?.expires_at ? `<t:${Math.floor(new Date(room.expires_at).getTime() / 1000)}:R>` : "Não configurado";
        const embed = new EmbedBuilder()
            .setColor("#7C3AED")
            .setTitle("💬 Controle do chat temporário")
            .setDescription(`Gerencie ${channel}. O dono e os administradores/cargos autorizados podem usar os controles.`)
            .addFields(
                { name: "Dono", value: owner ? `<@${owner.id}>` : "—", inline: true },
                { name: "Expira", value: expires, inline: true },
                { name: "Estado", value: room?.locked ? "Bloqueado" : "Aberto", inline: true }
            );
        await channel.send({ embeds: [embed], components: this.controlRows() }).catch(() => {});
    }

    static async createRoom(interaction) {
        const guild = interaction.guild;
        const member = interaction.member;
        const config = await TempChatRepository.get(guild.id);
        if (!config.enabled || !config.category_id) {
            return { ok: false, message: "O sistema de TempChat não está configurado." };
        }
        if (this.isUserProhibited(member, config)) {
            return { ok: false, message: "Você não pode criar ou entrar em chats temporários." };
        }

        const guildRooms = await TempChatRepository.getRooms(guild.id);
        if (guildRooms.length >= Number(config.max_rooms_per_guild)) {
            return { ok: false, message: "O limite total de chats temporários do servidor foi atingido." };
        }
        const ownerRooms = await TempChatRepository.getRoomsByOwner(guild.id, member.id);
        if (ownerRooms.length >= Number(config.max_rooms_per_user)) {
            return { ok: false, message: "Você já atingiu o limite de chats temporários simultâneos." };
        }

        const existing = ownerRooms.find(room => guild.channels.cache.get(room.channel_id));
        if (existing) {
            const channel = guild.channels.cache.get(existing.channel_id);
            if (channel) return { ok: true, channel, existing: true };
        }

        const name = this.formatName(config.name_template, member);
        const duration = Math.max(Number(config.min_duration), Math.min(Number(config.default_duration), Number(config.max_duration)));
        const expiresAt = new Date(Date.now() + duration * 60 * 1000).toISOString();
        const prohibitedOverwrites = [
            ...parseIds(config.prohibited_user_ids).map(id => ({
                id,
                deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]
            })),
            ...parseIds(config.prohibited_role_ids).map(id => ({
                id,
                deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]
            }))
        ];
        const channel = await guild.channels.create({
            name,
            type: ChannelType.GuildText,
            parent: config.category_id,
            topic: `Chat temporário de ${member.user.tag} • expira em ${duration} minutos`,
            permissionOverwrites: [
                {
                    id: guild.roles.everyone.id,
                    deny: [PermissionFlagsBits.ViewChannel]
                },
                {
                    id: member.id,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.ReadMessageHistory,
                        PermissionFlagsBits.ManageChannels
                    ]
                },
                ...prohibitedOverwrites
            ]
        });
        await TempChatRepository.addRoom(guild.id, channel.id, member.id, expiresAt);
        if (config.panel_channel_id) {
            const panel = guild.channels.cache.get(config.panel_channel_id);
            if (panel) await this.postCreationPanel(panel);
        }
        return { ok: true, channel, existing: false };
    }

    static async disable(guild) {
        await this.removeAllRooms(guild);
        const config = await TempChatRepository.get(guild.id);
        if (config.panel_channel_id) {
            const panel = guild.channels.cache.get(config.panel_channel_id);
            if (panel) await panel.delete("Desativação do TempChat").catch(() => {});
        }
        await TempChatRepository.set(guild.id, {
            enabled: 0,
            category_id: null,
            panel_channel_id: null
        });
    }

    static async removeAllRooms(guild) {
        const rooms = await TempChatRepository.getRooms(guild.id);
        for (const room of rooms) {
            const channel = guild.channels.cache.get(room.channel_id);
            if (channel) await channel.delete("Limpeza do TempChat").catch(() => {});
            await TempChatRepository.removeRoom(room.channel_id);
        }
    }

    static async cleanupGuild(guild) {
        const config = await TempChatRepository.get(guild.id);
        if (!config.enabled) return;
        const rooms = await TempChatRepository.getRooms(guild.id);
        for (const room of rooms) {
            const channel = guild.channels.cache.get(room.channel_id);
            const expired = room.expires_at && new Date(room.expires_at).getTime() <= Date.now();
            if (!channel || expired) {
                await TempChatRepository.removeRoom(room.channel_id);
                if (channel) await channel.delete("Chat temporário expirado").catch(() => {});
            }
        }
    }

    static start(client) {
        setInterval(() => {
            for (const guild of client.guilds.cache.values()) {
                this.cleanupGuild(guild).catch(error => {
                    console.error("❌ Falha na limpeza do TempChat:", error);
                });
            }
        }, 60 * 1000).unref?.();
    }

    static async transferOwnership(channel, oldOwnerId, newOwner) {
        await channel.permissionOverwrites.delete(oldOwnerId).catch(() => {});
        await channel.permissionOverwrites.edit(newOwner.id, {
            ViewChannel: true,
            SendMessages: true,
            ReadMessageHistory: true,
            ManageChannels: true,
            ManageMessages: true
        });
        await TempChatRepository.setRoom(channel.id, { owner_id: newOwner.id });
        return true;
    }
}

module.exports = TempChatManager;
