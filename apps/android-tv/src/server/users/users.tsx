// Users on the TV, the phone's UsersSection (the web's Users page):
// everyone Playarr knows about, found by name; the role new users get;
// invites nobody has answered. OK on a person opens them in the section's
// place: their role and whether they can use Playarr (each saved at once, as
// on the phone), and pages for their exceptions to the role and what Plex
// shares with them (saved with Save). Needs users.manage.
import {useState} from "react";
import type {Permission, PlayarrUser, PlexShare, RolesResponse, ServerInvite, ShareLibrary} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {
    type OverrideChoice, overrideOf, permissionGroups, searchUsers, userKind, userSeen, useCancelInvite, useRoles, useSetDefaultRole, useShares,
    useSyncUsers, useUpdateUser, useUser, useUsers, withOverride,
} from "@playarr/app-native";
import {ChoiceRow, Empty, Failed, Group, InfoRow, Loading, Note, Row, SaveBar, SectionPage, TextRow, ToggleRow, useConfirm} from "../kit";
import {Line, useLeaveGuard, usePage} from "../arr/ui";
import {InvitePage, SharePage} from "./sharing";

const DEFAULT = "__default";

/** Exceptions to the role, each permission following the role or always allowed or denied; saved with Save. */
function ExceptionsPage({user, roles, onClose}: { user: PlayarrUser; roles: RolesResponse; onClose: () => void }) {
    const update = useUpdateUser();
    const [overrides, setOverrides] = useState(user.overrides);
    const fromRole = new Set(roles.roles.find(r => r.id === user.roleId)?.permissions ?? []);
    const count = Object.keys(overrides).length;
    const dirty = JSON.stringify(overrides) !== JSON.stringify(user.overrides);
    const guard = useLeaveGuard(dirty, onClose);
    return (
        <SectionPage title={`${user.title}'s permissions`}
                     description={`Exceptions to the ${user.roleName} role. Leave a permission on Role to follow the role when it changes.`}
                     footer={<SaveBar dirty={dirty} saving={update.isPending} onDiscard={() => setOverrides(user.overrides)}
                                      onSave={() => update.mutate({id: user.id, title: user.title, update: {overrides}}, {onSuccess: onClose})}/>}>
            <Group>
                {/* Focus starts here as the page opens */}
                <Row label="Role" value={user.roleName} detail={count ? `${count} exception${count === 1 ? "" : "s"}` : "No exceptions"} chevron={false} hasTVPreferredFocus/>
            </Group>
            {permissionGroups(roles.permissions).map(([group, perms]) => (
                <Group key={group} title={group}>
                    {perms.map(p => (
                        <ChoiceRow<OverrideChoice> key={p.key} label={p.label} detail={fromRole.has(p.key) ? "Allowed by the role" : "Not in the role"}
                                                   value={overrideOf(overrides, p.key)} panelTitle={p.label} note={p.description}
                                                   options={[
                                                       {value: "inherit", label: "Role", detail: fromRole.has(p.key) ? "Allowed, as the role says" : "Not allowed, as the role says"},
                                                       {value: "allow", label: "Allow", detail: "Always, whatever the role"},
                                                       {value: "deny", label: "Deny", detail: "Never, whatever the role"},
                                                   ]}
                                                   onChange={v => setOverrides(o => withOverride(o, p.key as Permission, v))}/>
                    ))}
                </Group>
            ))}
            {guard}
        </SectionPage>
    );
}

type UserSub = "exceptions" | "share";

function UserPage({user, roles, isSelf, share, libraries}: {
    user: PlayarrUser; roles: RolesResponse; isSelf: boolean; share?: PlexShare; libraries: ShareLibrary[];
}) {
    const update = useUpdateUser();
    const sub = usePage<UserSub>();
    const locked = user.kind === "owner" || isSelf;
    const defaultRole = roles.roles.find(r => r.id === roles.defaultRoleId);
    const exceptions = Object.keys(user.overrides).length;
    const kind = userKind(user);
    if (sub.page === "exceptions") return <ExceptionsPage user={user} roles={roles} onClose={sub.close}/>;
    if (sub.page === "share" && share) return <SharePage share={share} name={user.title} libraries={libraries} onClose={sub.close}/>;
    return (
        <SectionPage title={user.title} description={[`${kind.label}${isSelf ? " · you" : ""}`, user.email].filter(Boolean).join(" · ")}>
            <Group>
                {/* Focus starts here as the page opens, or on the row Back came from */}
                <Row label="Account" icon={kind.icon} value={kind.label} chevron={false} hasTVPreferredFocus={!sub.used}/>
                <InfoRow label="Last here" value={user.disabled ? "Access off" : userSeen(user.lastSeen)}/>
                {user.username && user.username !== user.title ? <InfoRow label="Plex username" value={user.username}/> : null}
            </Group>
            <Group title="Access">
                {locked ? (
                    <InfoRow label="Role" value={user.roleName}
                             detail={user.kind === "owner" ? "The Plex server owner can always do everything." : "You can't change your own role."}/>
                ) : (
                    <ChoiceRow label="Role" value={user.assignedRoleId ?? DEFAULT} disabled={update.isPending}
                               onChange={key => update.mutate({id: user.id, title: user.title, update: {roleId: key === DEFAULT ? null : key}})}
                               options={[
                                   {value: DEFAULT, label: `Default (${defaultRole?.name ?? "User"})`, detail: "Follows the role new users get"},
                                   ...roles.roles.filter(r => r.id !== "owner").map(r => ({value: r.id, label: r.name, detail: r.description || undefined})),
                               ]}/>
                )}
                <ToggleRow label="Can use Playarr" detail={locked ? "Can't be changed" : "Turn off to lock them out without removing them"}
                           value={!user.disabled} disabled={locked || update.isPending}
                           onChange={on => update.mutate({id: user.id, title: user.title, update: {disabled: !on}})}/>
            </Group>
            {!locked ? (
                <Group title="More">
                    <Row label="Permission exceptions" icon="mdi:tune-variant" value={exceptions ? String(exceptions) : "None"}
                         detail="Allow or deny single permissions, whatever the role says" hasTVPreferredFocus={sub.focusBack("exceptions")}
                         onPress={() => sub.open("exceptions", "exceptions")}/>
                    {share ? (
                        <Row label="Libraries" icon="mdi:bookshelf" value={share.allLibraries ? "All" : `${share.libraryIds.length} of ${libraries.length}`}
                             detail="What Plex shares with them, and its limits" hasTVPreferredFocus={sub.focusBack("share")}
                             onPress={() => sub.open("share", "share")}/>
                    ) : null}
                </Group>
            ) : null}
        </SectionPage>
    );
}

function InviteLine({invite, onAsk}: { invite: ServerInvite; onAsk: (invite: ServerInvite, name: string) => void }) {
    const name = invite.username || invite.email || "Someone";
    const date = invite.createdAt ? new Date(invite.createdAt * 1000).toLocaleDateString(undefined, {month: "short", day: "numeric", year: "numeric"}) : null;
    return (
        <Line title={name} icon="mdi:email-outline" subtitle={[date ? `Invited ${date}` : "Invited", invite.email && invite.email !== name ? invite.email : null].filter(Boolean).join(" · ")}
              chips={[{label: "Waiting", tone: "warning"}]} onPress={() => onAsk(invite, name)}/>
    );
}

type UsersPage = { kind: "user"; id: number } | { kind: "invite" };

export default function Users() {
    const me = useUser();
    const roles = useRoles();
    const users = useUsers();
    const shares = useShares();
    const sync = useSyncUsers();
    const setDefault = useSetDefaultRole();
    const cancel = useCancelInvite();
    const confirm = useConfirm();
    const page = usePage<UsersPage>();
    const [search, setSearch] = useState("");
    const list = users.data ?? [];
    const shown = searchUsers(list, search);

    if (roles.isLoading || users.isLoading) return <SectionPage><Loading/></SectionPage>;
    if (users.isError && !users.data) {
        return <SectionPage><Failed title="Couldn't load users" error={users.error} onRetry={() => void users.refetch()}/></SectionPage>;
    }
    if (!roles.data) {
        return <SectionPage><Failed title="Couldn't load roles" error={roles.error} onRetry={() => void Promise.all([users.refetch(), roles.refetch()])}/></SectionPage>;
    }
    const open = page.page?.kind === "user" ? list.find(u => u.id === (page.page as { id: number }).id) : undefined;
    if (open) {
        return <UserPage key={open.id} user={open} roles={roles.data} isSelf={open.id === me.id} libraries={shares.data?.libraries ?? []}
                         share={shares.data?.shares.find(s => s.userId === open.id)}/>;
    }
    if (page.page?.kind === "invite" && shares.data) return <InvitePage libraries={shares.data.libraries} onClose={page.close}/>;
    const askCancel = (invite: ServerInvite, name: string) => confirm.ask({
        title: `Cancel the invite to ${name}?`,
        message: "They won't be able to accept it. You can invite them again later.",
        confirmLabel: "Cancel invite",
        onConfirm: () => cancel.mutate({id: invite.id, name}),
    });

    return (
        <SectionPage actions={<>
            <Button variant="flat" icon="mdi:account-sync" isLoading={sync.isPending} onPress={() => sync.mutate()}>Find Plex users</Button>
            <Button color="primary" icon="mdi:account-plus" isDisabled={!shares.data} onPress={() => page.open({kind: "invite"}, "invite")}>Invite</Button>
        </>}>
            {shares.isError ? <Note tone="warning">Couldn't read library sharing from plex.tv, so invites and libraries can't be changed right now.</Note> : null}
            <Group>
                <TextRow label="Search" value={search} onChange={setSearch} empty="Everyone" webPath={false} placeholder="A name, username or email"/>
                <ChoiceRow label="New users get" detail="The role someone has until you pick another" value={roles.data.defaultRoleId} disabled={setDefault.isPending}
                           options={roles.data.roles.filter(r => r.id !== "owner").map(r => ({value: r.id, label: r.name, detail: r.description || undefined}))}
                           onChange={id => {
                               const role = roles.data!.roles.find(r => r.id === id);
                               if (role) setDefault.mutate({roleId: role.id, name: role.name});
                           }}/>
            </Group>
            {shares.data?.invites.length ? (
                <Group title="Waiting for an answer">
                    {shares.data.invites.map(i => <InviteLine key={i.id} invite={i} onAsk={askCancel}/>)}
                </Group>
            ) : null}
            {!shown.length ? (
                <Empty icon="mdi:account-search-outline" title={list.length === 0 ? "Nobody yet" : "No users match"}
                       text={list.length === 0 ? "Find the people your Plex server is shared with." : undefined}/>
            ) : (
                <Group title={`People · ${shown.length}`}>
                    {shown.map(u => {
                        const kind = userKind(u);
                        const exceptions = Object.keys(u.overrides).length;
                        return (
                            <Line key={u.id} title={`${u.title}${u.id === me.id ? " (you)" : ""}`} thumb={{uri: u.thumb, round: true, icon: kind.icon}} dim={u.disabled}
                                  subtitle={`${kind.label}${u.email ? ` · ${u.email}` : ""}`} meta={[u.disabled ? "Access off" : userSeen(u.lastSeen)]}
                                  chips={[{label: u.roleName}, exceptions ? {label: `${exceptions} exception${exceptions === 1 ? "" : "s"}`, tone: "warning"} : null]}
                                  hasTVPreferredFocus={page.focusBack(String(u.id))} onPress={() => page.open({kind: "user", id: u.id}, String(u.id))}/>
                        );
                    })}
                </Group>
            )}
            {confirm.dialog}
        </SectionPage>
    );
}
