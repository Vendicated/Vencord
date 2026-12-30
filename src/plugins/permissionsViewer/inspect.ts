/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Channel, Guild, GuildMember, Role } from "@vencord/discord-types";
import { PermissionsBits as P } from "@webpack/common";

export function channelPermissions(voice: boolean) {
    const bits = [
        P.VIEW_CHANNEL, P.READ_MESSAGE_HISTORY, P.SEND_MESSAGES, P.ATTACH_FILES, P.EMBED_LINKS,
        P.SEND_TTS_MESSAGES, P.MENTION_EVERYONE, P.ADD_REACTIONS, P.MANAGE_MESSAGES,
        P.MANAGE_CHANNELS, P.MANAGE_ROLES, P.CREATE_INSTANT_INVITE, P.MANAGE_WEBHOOKS
    ];
    if (voice) bits.push(P.CONNECT, P.SPEAK, P.STREAM, P.USE_VAD, P.MUTE_MEMBERS, P.DEAFEN_MEMBERS, P.MOVE_MEMBERS);
    else bits.push(P.CREATE_PUBLIC_THREADS, P.CREATE_PRIVATE_THREADS, P.SEND_MESSAGES_IN_THREADS, P.MANAGE_THREADS);
    return bits;
}

export function sensitivePermissions() {
    return [P.ADMINISTRATOR, P.MANAGE_GUILD, P.MANAGE_ROLES, P.MANAGE_CHANNELS, P.MANAGE_WEBHOOKS,
        P.BAN_MEMBERS, P.KICK_MEMBERS, P.MODERATE_MEMBERS, P.MANAGE_MESSAGES, P.VIEW_AUDIT_LOG];
}

export interface Decision {
    allowed: boolean;
    reason: string;
}

export function inspectMember(guild: Guild, member: GuildMember | null, roles: Role[], channel?: Channel) {
    const admin = roles.find(r => r.permissions & P.ADMINISTRATOR);
    const timedOut = member?.communicationDisabledUntil && Date.parse(member.communicationDisabledUntil) > Date.now();
    const overrides = channel?.permissionOverwrites;

    function resolve(bit: bigint): Decision {
        if (member && guild.ownerId === member.userId) return { allowed: true, reason: "Server owner" };
        if (admin) return { allowed: true, reason: `Administrator · ${admin.name}` };
        if (timedOut && bit !== P.VIEW_CHANNEL && bit !== P.READ_MESSAGE_HISTORY)
            return { allowed: false, reason: "Member timed out" };

        if (overrides) {
            const direct = member && overrides[member.userId];
            if (direct && ((direct.allow | direct.deny) & bit))
                return { allowed: !!(direct.allow & bit), reason: "Member override" };

            // All matching role overwrites form one layer. An allow wins even from a lower role.
            const allow: string[] = [];
            const deny: string[] = [];
            for (const role of roles) {
                const rule = overrides[role.id];
                if (!rule || role.id === guild.id) continue;
                if (rule.allow & bit) allow.push(role.name);
                if (rule.deny & bit) deny.push(role.name);
            }
            if (allow.length) {
                const conflict = deny.length ? ` (overrides denial by ${deny.join(", ")})` : "";
                return { allowed: true, reason: `Channel · ${allow.join(", ")}${conflict}` };
            }
            if (deny.length) return { allowed: false, reason: `Channel · ${deny.join(", ")}` };

            const everyone = overrides[guild.id];
            if (everyone && ((everyone.allow | everyone.deny) & bit))
                return { allowed: !!(everyone.allow & bit), reason: "Channel · @everyone" };
        }

        const grants = roles.filter(r => r.permissions & bit);
        return { allowed: !!grants.length, reason: grants.map(r => r.name).join(", ") || "No role grants this" };
    }

    return (bit: bigint): Decision => {
        const result = resolve(bit);
        if (!channel || !result.allowed) return result;
        if (bit !== P.VIEW_CHANNEL && !resolve(P.VIEW_CHANNEL).allowed)
            return { allowed: false, reason: "Requires View Channel" };
        if ([P.ATTACH_FILES, P.EMBED_LINKS, P.MENTION_EVERYONE, P.SEND_TTS_MESSAGES].includes(bit) && !resolve(P.SEND_MESSAGES).allowed)
            return { allowed: false, reason: "Requires Send Messages" };
        if (channel.isVocal() && [P.SPEAK, P.STREAM, P.USE_VAD, P.MANAGE_CHANNELS, P.MUTE_MEMBERS, P.DEAFEN_MEMBERS, P.MOVE_MEMBERS].includes(bit) && !resolve(P.CONNECT).allowed)
            return { allowed: false, reason: "Requires Connect" };
        return result;
    };
}

export function channelRoleAccess(guild: Guild, roles: Role[], channel: Channel) {
    const everyone = roles.find(r => r.id === guild.id)!;
    const baseline = inspectMember(guild, null, [everyone], channel)(P.VIEW_CHANNEL);
    const rows = [{ role: everyone, value: { allowed: baseline.allowed, reason: "Default access" } }];
    for (const role of roles) {
        if (role === everyone) continue;
        const rule = channel.permissionOverwrites[role.id];
        const explicit = rule && ((rule.allow | rule.deny) & P.VIEW_CHANNEL);
        const admin = role.permissions & P.ADMINISTRATOR;
        const { allowed } = inspectMember(guild, null, [everyone, role], channel)(P.VIEW_CHANNEL);
        if (admin || explicit || allowed !== baseline.allowed) {
            const reason = admin ? "Administrator" : explicit ? "Role override" : "Server role";
            rows.push({ role, value: { allowed, reason } });
        }
    }
    return rows;
}
