/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Paragraph } from "@components/Paragraph";
import { channelPermissions, channelRoleAccess, Decision, inspectMember, sensitivePermissions } from "@plugins/permissionsViewer/inspect";
import { cl, getGuildPermissionSpecMap, getSortedRolesForMember, loadGetGuildPermissionSpecMap } from "@plugins/permissionsViewer/utils";
import { getUniqueUsername } from "@utils/discord";
import type { Channel, Guild, GuildMember, RenderModalProps, Role } from "@vencord/discord-types";
import { PermissionOverwriteType } from "@vencord/discord-types/enums";
import { ChannelStore, GuildMemberStore, GuildRoleStore, GuildStore, Modal, openModalLazy, PermissionsBits as P, PermissionStore, SearchableSelect, SelectedChannelStore, TextInput, useMemo, UserStore, useState, useStateFromStores } from "@webpack/common";

import { PermissionAllowedIcon, PermissionDeniedIcon } from "./icons";

const views = ["Member", "Compare", "Simulate", "Channel access", "Sensitive roles"] as const;
type View = typeof views[number];

function memberName(guildId: string, id: string) {
    const user = UserStore.getUser(id);
    const nick = GuildMemberStore.getNick(guildId, id);
    const name = user ? getUniqueUsername(user) : id;
    return nick && nick !== name ? `${nick} (${name})` : name;
}

function Result({ value }: { value: Decision; }) {
    return (
        <td>
            <div className={cl("decision")}>
                {value.allowed ? <PermissionAllowedIcon /> : <PermissionDeniedIcon />}
                <span>{value.reason}</span>
            </div>
        </td>
    );
}

interface MemberProps {
    guild: Guild;
    channel?: Channel;
    member: GuildMember;
    view: View;
    title: (bit: bigint) => string;
}

function MemberPermissions({ guild, channel, member, view, title }: MemberProps) {
    const [server, setServer] = useState(false);
    const [otherId, setOtherId] = useState<string>();
    const [removedId, setRemovedId] = useState<string>();
    const [diffOnly, setDiffOnly] = useState(true);
    const [query, setQuery] = useState("");
    const other = useStateFromStores([GuildMemberStore], () => {
        if (view === "Compare" && otherId) return GuildMemberStore.getMember(guild.id, otherId);
    }, [view, guild.id, otherId]);
    const candidates = useMemo(() => view === "Compare"
        ? GuildMemberStore.getMemberIds(guild.id)
            .filter(id => id !== member.userId)
            .map(id => ({ label: memberName(guild.id, id), value: id }))
        : [], [view, guild.id, member.userId]);

    const missingRoles = (m: GuildMember) => m.roles.some(id => !GuildRoleStore.getRole(guild.id, id));
    if (missingRoles(member) || (other && missingRoles(other)))
        return <Paragraph>Some roles are missing from the cache. Reopen the inspector after the server loads.</Paragraph>;

    const roles = getSortedRolesForMember(guild, member);
    const removable = roles.filter(r => r.id !== guild.id);
    const removed = removable.find(r => r.id === removedId);
    const scope = server ? undefined : channel;
    const bits = scope ? channelPermissions(scope.isVocal()) : Object.values(P);
    const before = inspectMember(guild, member, roles, scope);
    const after = other
        ? inspectMember(guild, other, getSortedRolesForMember(guild, other), scope)
        : view === "Simulate" && removed
            ? inspectMember(guild, member, roles.filter(r => r !== removed), scope)
            : null;
    const filter = query.trim().toLowerCase();
    const rows = bits.map(bit => ({ bit, name: title(bit), left: before(bit), right: after?.(bit) }))
        .filter(row => row.name.toLowerCase().includes(filter))
        .filter(row => !row.right || !diffOnly || row.left.allowed !== row.right.allowed);

    return (
        <>
            <div className={cl("controls")}>
                {channel && (
                    <Button size="small" variant="secondary" onClick={() => setServer(!server)}>
                        {server ? `Inspect #${channel.name}` : "Inspect server"}
                    </Button>
                )}
                <Paragraph weight="semibold">{scope ? `#${scope.name}` : "Server permissions"}</Paragraph>
            </div>
            {view === "Compare" && (
                <SearchableSelect
                    options={candidates}
                    value={otherId}
                    placeholder="Choose another cached member"
                    onChange={setOtherId}
                    maxVisibleItems={6}
                    closeOnSelect
                />
            )}
            {view === "Simulate" && (
                <>
                    <Paragraph>Preview removing one role. No roles will be changed.</Paragraph>
                    <SearchableSelect
                        options={removable.map(r => ({ label: r.name, value: r.id }))}
                        placeholder={removable.length ? "Choose a role to exclude" : "No roles to exclude"}
                        isDisabled={!removable.length}
                        value={removed?.id}
                        onChange={setRemovedId}
                        maxVisibleItems={6}
                        closeOnSelect
                    />
                </>
            )}
            <div className={cl("controls")}>
                <TextInput value={query} onChange={setQuery} placeholder="Filter permissions" />
                {after && (
                    <label>
                        <input type="checkbox" checked={diffOnly} onChange={e => setDiffOnly(e.currentTarget.checked)} />
                        Differences only
                    </label>
                )}
            </div>
            {otherId && view === "Compare" && !other && <Paragraph>Member data unavailable.</Paragraph>}
            <div className={cl("results")}>
                <table>
                    <thead>
                        <tr>
                            <th>Permission</th>
                            <th>{memberName(guild.id, member.userId)}</th>
                            {after && <th>{other ? memberName(guild.id, other.userId) : `Without ${removed?.name}`}</th>}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(({ bit, name, left, right }) => (
                            <tr key={String(bit)}>
                                <th scope="row">{name}</th>
                                <Result value={left} />
                                {right && <Result value={right} />}
                            </tr>
                        ))}
                    </tbody>
                </table>
                {!rows.length && <Paragraph>{filter ? "No matching permissions." : "No permission differences."}</Paragraph>}
            </div>
            <Paragraph size="xs">Based on cached roles and overrides. Role hierarchy, verification and individual action restrictions can still apply.</Paragraph>
        </>
    );
}

function ChannelAccess({ channel, roles, guild }: { channel: Channel; roles: Role[]; guild: Guild; }) {
    const entries = Object.values(channel.permissionOverwrites).filter(o => (o.allow | o.deny) & P.VIEW_CHANNEL);
    const members = entries.filter(o => o.type === PermissionOverwriteType.MEMBER);
    const missing = entries.some(o => o.type === PermissionOverwriteType.ROLE && !GuildRoleStore.getRole(guild.id, o.id));

    return (
        <>
            <Paragraph>View Channel in #{channel.name} · Each role is evaluated with @everyone.</Paragraph>
            {missing && <Paragraph>Some role overrides could not be resolved. This list is incomplete.</Paragraph>}
            <div className={cl("results")}>
                <table>
                    <thead><tr><th>Role or member</th><th>Access rule</th></tr></thead>
                    <tbody>
                        <tr><th scope="row">{memberName(guild.id, guild.ownerId)}</th><Result value={{ allowed: true, reason: "Server owner" }} /></tr>
                        {channelRoleAccess(guild, roles, channel).map(({ role, value }) => (
                            <tr key={role.id}><th scope="row">{role.name}</th><Result value={value} /></tr>
                        ))}
                        {members.map(o => (
                            <tr key={o.id}>
                                <th scope="row">{memberName(guild.id, o.id)}</th>
                                <Result value={{ allowed: !!(o.allow & P.VIEW_CHANNEL), reason: "Member override" }} />
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <Paragraph size="xs">Only access rules are listed. Owners and administrators bypass overrides. Member rules take priority over roles. A role allow wins over another role’s deny.</Paragraph>
        </>
    );
}

function SensitiveRoles({ roles, title }: { roles: Role[]; title: MemberProps["title"]; }) {
    const bits = sensitivePermissions();
    const rows = roles.map(role => ({ role, grants: bits.filter(bit => role.permissions & bit) }))
        .filter(row => row.grants.length);
    if (!rows.length) return <Paragraph>No roles grant the selected sensitive permissions.</Paragraph>;

    return (
        <div className={cl("results")}>
            <table>
                <thead><tr><th>Role</th><th>Sensitive permissions granted</th></tr></thead>
                <tbody>
                    {rows.map(({ role, grants }) => (
                        <tr key={role.id}>
                            <th scope="row">{role.name}</th>
                            <td>{grants.map(title).join(", ")}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

interface InspectorProps {
    guildId: string;
    userId: string;
    channelId?: string;
    initialView: View;
    modalProps: RenderModalProps;
}

const Inspector = ErrorBoundary.wrap(({ guildId, userId, channelId, initialView, modalProps }: InspectorProps) => {
    const [view, setView] = useState(initialView);
    const guild = useStateFromStores([GuildStore], () => GuildStore.getGuild(guildId));
    const member = useStateFromStores([GuildMemberStore], () => GuildMemberStore.getMember(guildId, userId));
    const roles = useStateFromStores([GuildRoleStore], () => GuildRoleStore.getSortedRoles(guildId));
    const channel = useStateFromStores([ChannelStore, PermissionStore], () => {
        const target = channelId && ChannelStore.getChannel(channelId);
        const parent = target && target.isThread() ? ChannelStore.getChannel(target.parent_id) : target;
        if (parent && parent.guild_id === guildId && PermissionStore.can(P.VIEW_CHANNEL, parent)) return parent;
    });
    const names = useMemo(() => guild && getGuildPermissionSpecMap(guild), [guild]);
    const title = (bit: bigint): string => names?.[String(bit)]?.title ?? String(bit);

    function renderView() {
        if (!guild || !roles.some(r => r.id === guildId)) return <Paragraph>Server data unavailable.</Paragraph>;
        if (view === "Sensitive roles") return <SensitiveRoles roles={roles} title={title} />;
        if (view === "Channel access") {
            if (!channel) return <Paragraph>Channel unavailable.</Paragraph>;
            return <ChannelAccess channel={channel} roles={roles} guild={guild} />;
        }
        if (!member) return <Paragraph>Member data unavailable.</Paragraph>;
        return <MemberPermissions guild={guild} channel={channel} member={member} view={view} title={title} />;
    }

    return (
        <Modal {...modalProps} title="Inspect Permissions" subtitle={guild?.name} size="xl">
            <div className={cl("inspector")}>
                <div className={cl("controls")}>
                    {views.map(tab => (
                        <Button
                            key={tab}
                            size="small"
                            variant={view === tab ? "primary" : "secondary"}
                            aria-pressed={view === tab}
                            disabled={tab === "Channel access" && !channel}
                            onClick={() => setView(tab)}
                        >
                            {tab}
                        </Button>
                    ))}
                </div>
                {renderView()}
            </div>
        </Modal>
    );
}, { noop: false });

export function openInspector(guildId: string, userId: string | undefined, channelId: string | undefined, initialView: View) {
    const target = userId ?? UserStore.getCurrentUser().id;
    const currentChannel = channelId ?? SelectedChannelStore.getChannelId(guildId);
    return openModalLazy(async () => {
        await loadGetGuildPermissionSpecMap();
        return modalProps => (
            <Inspector guildId={guildId} userId={target} channelId={currentChannel} initialView={initialView} modalProps={modalProps} />
        );
    });
}
