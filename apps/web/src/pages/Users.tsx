import {
    Avatar,
    Button,
    Checkbox,
    Chip,
    Input,
    Modal,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    Pagination,
    Select,
    SelectItem,
    Spinner,
    Switch,
    Tab,
    Tabs,
    Textarea,
    Tooltip,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMemo, useState} from "react";
import {useAuditLog, useDeleteRole, useRoles, useSaveRole, useSetDefaultRole, useShares, useSyncUsers, useUpdateUser, useUsers} from "../hooks/useUsers.ts";
import type {Permission, PermissionInfo, PlayarrRole, PlayarrUser, PlexShare, RolesResponse, ShareLibrary} from "../lib/types.ts";
import {InviteModal, PendingInvites, ShareModal} from "../components/settings/Sharing.tsx";
import {useAuth} from "../providers/AuthProvider.tsx";

const KIND: Record<PlayarrUser["kind"], { label: string; icon: string }> = {
    owner: {label: "Owner", icon: "mdi:crown-outline"},
    home: {label: "Plex Home", icon: "mdi:home-account"},
    shared: {label: "Shared with", icon: "mdi:account-arrow-right-outline"},
    guest: {label: "Guest account", icon: "mdi:account-question-outline"},
};

function ago(ms?: number | null): string {
    if (!ms) return "Never signed in";
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 90) return "Active now";
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    if (s < 86400 * 30) return `${Math.round(s / 86400)} days ago`;
    return new Date(ms).toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

function groups(catalog: PermissionInfo[]) {
    const out = new Map<string, PermissionInfo[]>();
    for (const p of catalog) out.set(p.group, [...(out.get(p.group) ?? []), p]);
    return [...out.entries()];
}

/* Users ─────────────────────────────────────────────────────────────────── */

/** Per-user exceptions to the role: inherit, always allow or always deny. */
function ExceptionsModal({user, roles, onClose}: { user: PlayarrUser; roles: RolesResponse; onClose: () => void }) {
    const update = useUpdateUser();
    const [overrides, setOverrides] = useState(user.overrides);
    const role = roles.roles.find(r => r.id === user.roleId);
    const fromRole = new Set(role?.permissions ?? []);
    const set = (key: Permission, value: "inherit" | "allow" | "deny") => {
        const next = {...overrides};
        if (value === "inherit") delete next[key];
        else next[key] = value === "allow";
        setOverrides(next);
    };
    const changed = Object.keys(overrides).length;
    return (
        <Modal isOpen onClose={onClose} size="2xl" scrollBehavior="inside" backdrop="blur">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    {user.title}'s permissions
                    <span className="text-sm font-normal text-default-500">
                        Exceptions to the {user.roleName} role. Leave a permission on “Role” to follow the role when it changes.
                    </span>
                </ModalHeader>
                <ModalBody className="gap-5">
                    {groups(roles.permissions).map(([group, perms]) => (
                        <section key={group}>
                            <h3 className="text-xs font-semibold text-default-500 mb-2">{group}</h3>
                            <ul className="flex flex-col divide-y divide-white/5">
                                {perms.map(p => {
                                    const value = overrides[p.key] === undefined ? "inherit" : overrides[p.key] ? "allow" : "deny";
                                    return (
                                        <li key={p.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                            <div className="min-w-0 flex-1">
                                                <p className="text-sm">{p.label}</p>
                                                <p className="text-xs text-default-500">
                                                    {fromRole.has(p.key) ? "Allowed by the role" : "Not in the role"}
                                                </p>
                                            </div>
                                            <Tabs aria-label={`${p.label} for ${user.title}`} size="sm" radius="full"
                                                  selectedKey={value} onSelectionChange={k => set(p.key, k as "inherit" | "allow" | "deny")}>
                                                <Tab key="inherit" title="Role"/>
                                                <Tab key="allow" title="Allow"/>
                                                <Tab key="deny" title="Deny"/>
                                            </Tabs>
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    ))}
                </ModalBody>
                <ModalFooter className="justify-between">
                    <span className="text-xs text-default-500 self-center">{changed === 0 ? "No exceptions" : `${changed} exception${changed === 1 ? "" : "s"}`}</span>
                    <div className="flex gap-2">
                        <Button variant="light" onPress={onClose}>Cancel</Button>
                        <Button color="primary" isLoading={update.isPending}
                                onPress={() => update.mutate({id: user.id, title: user.title, update: {overrides}}, {onSuccess: onClose})}>
                            Save
                        </Button>
                    </div>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function UserRow({user, roles, isSelf, share, libraries}: {
    user: PlayarrUser;
    roles: RolesResponse;
    isSelf: boolean;
    /** The Plex share behind this user, when the server is shared with them. */
    share?: PlexShare;
    libraries: ShareLibrary[];
}) {
    const update = useUpdateUser();
    const [editing, setEditing] = useState(false);
    const [sharing, setSharing] = useState(false);
    const locked = user.kind === "owner" || isSelf;
    const defaultRole = roles.roles.find(r => r.id === roles.defaultRoleId);
    const exceptions = Object.keys(user.overrides).length;
    const assignable = roles.roles.filter(r => r.id !== "owner");
    const kind = KIND[user.kind] ?? KIND.shared;

    return (
        <li className={`flex flex-wrap md:flex-nowrap items-center gap-x-4 gap-y-2 px-4 py-3 ${user.disabled ? "opacity-60" : ""}`}>
            <div className="flex items-center gap-3 min-w-0 flex-1 basis-56">
                <Avatar src={user.thumb || undefined} name={user.title} size="sm" className="shrink-0"
                        imgProps={{referrerPolicy: "no-referrer"}}/>
                <div className="min-w-0">
                    <p className="font-medium truncate">
                        {user.title}
                        {isSelf && <span className="text-default-500 font-normal"> (you)</span>}
                    </p>
                    <p className="text-xs text-default-500 truncate flex items-center gap-1">
                        <Icon icon={kind.icon} width="13" aria-hidden/>{kind.label}
                        {user.email && <span className="truncate">· {user.email}</span>}
                    </p>
                </div>
            </div>
            <span className="text-xs text-default-500 w-28 shrink-0 tabular-nums">{user.disabled ? "Access off" : ago(user.lastSeen)}</span>
            <div className="w-48 shrink-0">
                {locked ? (
                    <p className="text-sm px-1">{user.roleName}</p>
                ) : (
                    <Select aria-label={`${user.title}'s role`} size="sm" selectedKeys={[user.assignedRoleId ?? "__default"]}
                            isDisabled={update.isPending}
                            onSelectionChange={keys => {
                                const key = [...keys][0] as string | undefined;
                                if (!key) return;
                                update.mutate({id: user.id, title: user.title, update: {roleId: key === "__default" ? null : key}});
                            }}>
                        {[
                            <SelectItem key="__default" textValue={`Default (${defaultRole?.name ?? "User"})`}>
                                Default ({defaultRole?.name ?? "User"})
                            </SelectItem>,
                            ...assignable.map(r => <SelectItem key={r.id} textValue={r.name}>{r.name}</SelectItem>),
                        ]}
                    </Select>
                )}
            </div>
            <div className="flex items-center gap-2 shrink-0 ml-auto">
                {share && !locked ? (
                    <Button size="sm" className="w-32" variant="flat" onPress={() => setSharing(true)} aria-label={`Libraries ${user.title} can see`}
                            startContent={<Icon icon="mdi:bookshelf" width="16"/>}>
                        {share.allLibraries ? "All libraries" : `${share.libraryIds.length} of ${libraries.length}`}
                    </Button>
                ) : libraries.length > 0 && <span className="hidden md:block w-32"/>}
                <Tooltip content={locked ? "Can't be changed" : exceptions ? `${exceptions} exception${exceptions === 1 ? "" : "s"} to the role` : "Exceptions to the role"}
                         delay={300} closeDelay={0}>
                    <span>
                        <Button size="sm" variant="flat" isDisabled={locked} onPress={() => setEditing(true)}
                                startContent={<Icon icon="mdi:tune-variant" width="16"/>}>
                            {exceptions ? `${exceptions}` : "Permissions"}
                        </Button>
                    </span>
                </Tooltip>
                <Switch size="sm" aria-label={`${user.title} can use Playarr`} isSelected={!user.disabled} isDisabled={locked || update.isPending}
                        onValueChange={on => update.mutate({id: user.id, title: user.title, update: {disabled: !on}})}/>
            </div>
            {sharing && share && <ShareModal share={share} name={user.title} libraries={libraries} onClose={() => setSharing(false)}/>}
            {editing && <ExceptionsModal user={user} roles={roles} onClose={() => setEditing(false)}/>}
        </li>
    );
}

function UsersTab({roles}: { roles: RolesResponse }) {
    const {user: me} = useAuth();
    const {data: users = [], isLoading} = useUsers();
    const sync = useSyncUsers();
    const setDefault = useSetDefaultRole();
    const [search, setSearch] = useState("");
    const {data: shares, isError: sharesFailed} = useShares();
    const [inviting, setInviting] = useState(false);
    const shown = useMemo(() => {
        const q = search.trim().toLowerCase();
        return q ? users.filter(u => [u.title, u.username, u.email].some(v => v?.toLowerCase().includes(q))) : users;
    }, [users, search]);
    const assignable = roles.roles.filter(r => r.id !== "owner");

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-3">
                <Input id="users-search" aria-label="Search users" placeholder="Search users" size="sm" className="w-full sm:w-64"
                       value={search} onValueChange={setSearch} isClearable onClear={() => setSearch("")}
                       startContent={<Icon icon="mdi:magnify" width="18" className="text-default-400"/>}/>
                <Select id="default-role" label="New users get" labelPlacement="outside-left" size="sm" className="w-auto min-w-56"
                        selectedKeys={[roles.defaultRoleId]} isDisabled={setDefault.isPending}
                        onSelectionChange={keys => {
                            const id = [...keys][0] as string | undefined;
                            const role = assignable.find(r => r.id === id);
                            if (role && role.id !== roles.defaultRoleId) setDefault.mutate({roleId: role.id, name: role.name});
                        }}>
                    {assignable.map(r => <SelectItem key={r.id} textValue={r.name}>{r.name}</SelectItem>)}
                </Select>
                <Button size="sm" variant="flat" className="ml-auto" isLoading={sync.isPending} onPress={() => sync.mutate()}
                        startContent={sync.isPending ? undefined : <Icon icon="mdi:account-sync" width="18"/>}>
                    Find Plex users
                </Button>
                <Button size="sm" color="primary" isDisabled={!shares} onPress={() => setInviting(true)}
                        startContent={<Icon icon="mdi:account-plus" width="18"/>}>
                    Invite
                </Button>
            </div>
            {sharesFailed && (
                <p className="text-sm text-default-500">Couldn't read library sharing from plex.tv, so invites and libraries can't be changed right now.</p>
            )}
            <PendingInvites shares={shares}/>
            {isLoading ? (
                <div className="flex justify-center py-16"><Spinner/></div>
            ) : shown.length === 0 ? (
                <div className="py-16 text-center text-default-500">
                    <Icon icon="mdi:account-search-outline" width="40" className="mb-2"/>
                    <p>{users.length === 0 ? "Nobody yet. Find the people your Plex server is shared with." : "No users match your search."}</p>
                </div>
            ) : (
                <ul className="rounded-large bg-content1/60 ring-1 ring-white/5 divide-y divide-white/5">
                    {shown.map(u => (
                        <UserRow key={u.id} user={u} roles={roles} isSelf={u.id === me?.id} libraries={shares?.libraries ?? []}
                                 share={shares?.shares.find(s => s.userId === u.id)}/>
                    ))}
                </ul>
            )}
            {inviting && shares && <InviteModal libraries={shares.libraries} onClose={() => setInviting(false)}/>}
        </div>
    );
}

/* Roles ─────────────────────────────────────────────────────────────────── */

function RoleModal({role, catalog, onClose}: { role: Partial<PlayarrRole> & { copyOf?: string }; catalog: PermissionInfo[]; onClose: () => void }) {
    const save = useSaveRole();
    const editing = !!role.id && !role.preset;
    const [name, setName] = useState(role.copyOf ? `${role.copyOf} (copy)` : role.name ?? "");
    const [description, setDescription] = useState(role.description ?? "");
    const [perms, setPerms] = useState<Set<Permission>>(new Set(role.permissions ?? []));
    const toggle = (p: Permission, on: boolean) => {
        const next = new Set(perms);
        if (on) next.add(p); else next.delete(p);
        setPerms(next);
    };
    return (
        <Modal isOpen onClose={onClose} size="2xl" scrollBehavior="inside" backdrop="blur">
            <ModalContent>
                <ModalHeader>{editing ? `Edit ${role.name}` : "New role"}</ModalHeader>
                <ModalBody className="gap-4">
                    <Input id="role-name" label="Name" labelPlacement="outside" placeholder="Curator" value={name} onValueChange={setName}
                           maxLength={40} isRequired autoFocus/>
                    <Textarea id="role-description" label="Description" labelPlacement="outside" placeholder="What people with this role look after"
                              value={description} onValueChange={setDescription} maxLength={200} minRows={2}/>
                    {groups(catalog).map(([group, items]) => (
                        <section key={group}>
                            <h3 className="text-xs font-semibold text-default-500 mb-2">{group}</h3>
                            <div className="flex flex-col gap-2.5">
                                {items.map(p => (
                                    <Checkbox key={p.key} id={`role-perm-${p.key}`} isSelected={perms.has(p.key)}
                                              onValueChange={on => toggle(p.key, on)} classNames={{label: "flex flex-col"}}>
                                        <span className="text-sm">{p.label}</span>
                                        <span className="text-xs text-default-500">{p.description}</span>
                                    </Checkbox>
                                ))}
                            </div>
                        </section>
                    ))}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isDisabled={!name.trim()} isLoading={save.isPending}
                            onPress={() => save.mutate({id: editing ? role.id : undefined, role: {name: name.trim(), description: description.trim(), permissions: [...perms]}},
                                {onSuccess: onClose})}>
                        {editing ? "Save" : "Create role"}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function RolesTab({roles}: { roles: RolesResponse }) {
    const [editing, setEditing] = useState<(Partial<PlayarrRole> & { copyOf?: string }) | null>(null);
    const [deleting, setDeleting] = useState<PlayarrRole | null>(null);
    const remove = useDeleteRole();
    const labels = new Map(roles.permissions.map(p => [p.key, p.label]));
    const total = roles.permissions.length;

    return (
        <div className="flex flex-col gap-3">
            <div className="flex justify-end">
                <Button size="sm" color="primary" startContent={<Icon icon="mdi:plus" width="18"/>}
                        onPress={() => setEditing({permissions: []})}>
                    New role
                </Button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {roles.roles.map(r => (
                    <section key={r.id} className="rounded-large bg-content1/60 ring-1 ring-white/5 p-4 flex flex-col gap-3 min-w-0">
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <h3 className="font-semibold flex items-center gap-2">
                                    {r.name}
                                    {r.preset && <Chip size="sm" variant="flat" className="h-5">Preset</Chip>}
                                    {r.id === roles.defaultRoleId && <Chip size="sm" variant="flat" color="primary" className="h-5">Default</Chip>}
                                </h3>
                                <p className="text-sm text-default-500">{r.description || "No description"}</p>
                            </div>
                            <div className="flex gap-1 shrink-0">
                                {r.id !== "owner" && (
                                    <Tooltip content="Make a copy" delay={300} closeDelay={0}>
                                        <Button isIconOnly size="sm" variant="light" aria-label={`Copy ${r.name}`}
                                                onPress={() => setEditing({permissions: r.permissions, description: r.description, copyOf: r.name})}>
                                            <Icon icon="mdi:content-copy" width="16"/>
                                        </Button>
                                    </Tooltip>
                                )}
                                {!r.preset && (
                                    <>
                                        <Tooltip content="Edit" delay={300} closeDelay={0}>
                                            <Button isIconOnly size="sm" variant="light" aria-label={`Edit ${r.name}`} onPress={() => setEditing(r)}>
                                                <Icon icon="mdi:pencil" width="16"/>
                                            </Button>
                                        </Tooltip>
                                        <Tooltip content="Delete" delay={300} closeDelay={0}>
                                            <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Delete ${r.name}`} onPress={() => setDeleting(r)}>
                                                <Icon icon="mdi:delete-outline" width="16"/>
                                            </Button>
                                        </Tooltip>
                                    </>
                                )}
                            </div>
                        </div>
                        <p className="text-xs text-default-500">
                            {r.userCount} {r.userCount === 1 ? "user" : "users"} · {r.permissions.length === total ? "every permission" : `${r.permissions.length} of ${total} permissions`}
                        </p>
                        {r.permissions.length > 0 && r.permissions.length < total && (
                            <div className="flex flex-wrap gap-1.5">
                                {r.permissions.map(p => <Chip key={p} size="sm" variant="bordered">{labels.get(p) ?? p}</Chip>)}
                            </div>
                        )}
                    </section>
                ))}
            </div>
            {editing && <RoleModal role={editing} catalog={roles.permissions} onClose={() => setEditing(null)}/>}
            {deleting && (
                <Modal isOpen onClose={() => setDeleting(null)} size="sm" backdrop="blur">
                    <ModalContent>
                        <ModalHeader>Delete {deleting.name}?</ModalHeader>
                        <ModalBody>
                            <p className="text-sm text-default-500">
                                {deleting.userCount > 0
                                    ? `${deleting.userCount} ${deleting.userCount === 1 ? "user moves" : "users move"} to the default role.`
                                    : "Nobody has this role."}
                                {deleting.id === roles.defaultRoleId && " New users will get the User role."}
                            </p>
                        </ModalBody>
                        <ModalFooter>
                            <Button variant="light" onPress={() => setDeleting(null)}>Cancel</Button>
                            <Button color="danger" isLoading={remove.isPending}
                                    onPress={() => remove.mutate({id: deleting.id, name: deleting.name}, {onSuccess: () => setDeleting(null)})}>
                                Delete role
                            </Button>
                        </ModalFooter>
                    </ModalContent>
                </Modal>
            )}
        </div>
    );
}

/* Audit log ─────────────────────────────────────────────────────────────── */

function AuditTab() {
    const [page, setPage] = useState(1);
    const {data, isLoading} = useAuditLog(page);
    const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (!data || data.records.length === 0) {
        return (
            <div className="py-16 text-center text-default-500">
                <Icon icon="mdi:clipboard-text-clock-outline" width="40" className="mb-2"/>
                <p>Changes people make with their permissions show up here.</p>
            </div>
        );
    }
    return (
        <div className="flex flex-col gap-3">
            <ul className="rounded-large bg-content1/60 ring-1 ring-white/5 divide-y divide-white/5">
                {data.records.map(e => (
                    <li key={e.id} className="flex flex-wrap md:flex-nowrap items-baseline gap-x-4 gap-y-0.5 px-4 py-2.5 text-sm">
                        <span className="text-xs text-default-500 tabular-nums w-36 shrink-0">
                            {new Date(e.at).toLocaleString(undefined, {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"})}
                        </span>
                        <span className="font-medium w-32 shrink-0 truncate">{e.userTitle}</span>
                        <span className="min-w-0 flex-1">
                            {e.action}
                            {e.target && <span className="text-default-500 break-all"> · {e.target}</span>}
                            {e.detail && !e.detail.includes(".") && <span className="text-default-500"> ({e.detail})</span>}
                        </span>
                    </li>
                ))}
            </ul>
            {pages > 1 && (
                <div className="flex justify-center">
                    <Pagination total={pages} page={page} onChange={setPage} size="sm" showControls isCompact/>
                </div>
            )}
        </div>
    );
}

/* Page ──────────────────────────────────────────────────────────────────── */

/** One Users section of the Server area: people, roles or the audit log. */
export default function Users({tab}: { tab: "users" | "roles" | "audit" }) {
    const {data: roles, isLoading, isError} = useRoles(tab !== "audit");
    if (tab === "audit") return <AuditTab/>;
    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (isError || !roles) return <p className="text-default-500 py-16 text-center">Couldn't load roles.</p>;
    return tab === "roles" ? <RolesTab roles={roles}/> : <UsersTab roles={roles}/>;
}
