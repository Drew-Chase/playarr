// Users: everyone Playarr knows about. Open one to change its role, turn its
// access off, set exceptions to the role, or change what Plex shares with it.
import {useMemo, useState} from "react";
import {ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View} from "react-native";
import type {Permission, PlayarrUser, PlexShare, RolesResponse, ShareLibrary} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, Sheet} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {useUser} from "../../session";
import {Divided, Line, Section} from "../ui";
import {Avatar, Body, GroupTitle, groups, Retry, Toggle} from "./kit";
import {InviteSheet, PendingInvites, ShareSheet} from "./Sharing";
import {useRoles, useSetDefaultRole, useShares, useSyncUsers, useUpdateUser, useUsers} from "./hooks";

const KIND: Record<PlayarrUser["kind"], { label: string; icon: string }> = {
    owner: {label: "Owner", icon: "mdi:crown-outline"},
    home: {label: "Plex Home", icon: "mdi:home-account"},
    shared: {label: "Shared with", icon: "mdi:account-arrow-right-outline"},
    guest: {label: "Guest account", icon: "mdi:account-question-outline"},
};

/** When someone was last here; the server's times for users are milliseconds. */
function seen(ms?: number | null): string {
    if (!ms) return "Never signed in";
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 90) return "Active now";
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    if (s < 86400 * 30) return `${Math.round(s / 86400)} days ago`;
    return new Date(ms).toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

/** A row of options of which one is picked, drawn as a list. */
function Pick({options, value, onChange, disabled}: { options: { key: string; label: string; detail?: string }[]; value: string; onChange: (key: string) => void; disabled?: boolean }) {
    return (
        <View className="bg-content2 rounded-large overflow-hidden">
            <Divided>{options.map(o => (
                <Pressable key={o.key} disabled={disabled} onPress={() => onChange(o.key)} accessibilityRole="radio" accessibilityState={{selected: o.key === value}}
                           className="flex-row items-center gap-3 px-4 py-3">
                    <View className="flex-1">
                        <Text className="text-foreground text-sm">{o.label}</Text>
                        {o.detail ? <Text className="text-default-500 text-xs">{o.detail}</Text> : null}
                    </View>
                    {o.key === value ? <Icon icon="mdi:check" size={18} color={colors.primary.DEFAULT}/> : null}
                </Pressable>
            ))}</Divided>
        </View>
    );
}

/** Per-user exceptions to the role: follow it, always allow or always deny. */
function ExceptionsSheet({user, roles, onBack}: { user: PlayarrUser; roles: RolesResponse; onBack: () => void }) {
    const update = useUpdateUser();
    const [overrides, setOverrides] = useState(user.overrides);
    const fromRole = new Set(roles.roles.find(r => r.id === user.roleId)?.permissions ?? []);
    const set = (key: Permission, value: "inherit" | "allow" | "deny") => {
        const next = {...overrides};
        if (value === "inherit") delete next[key]; else next[key] = value === "allow";
        setOverrides(next);
    };
    const count = Object.keys(overrides).length;
    const options = [{key: "inherit", label: "Role"}, {key: "allow", label: "Allow"}, {key: "deny", label: "Deny"}] as const;
    return (
        <Sheet isOpen onClose={onBack} title={`${user.title}'s permissions`}
               actions={<>
                   <Button variant="light" onPress={onBack}>Back</Button>
                   <Button color="primary" isLoading={update.isPending}
                           onPress={() => update.mutate({id: user.id, title: user.title, update: {overrides}}, {onSuccess: onBack})}>Save</Button>
               </>}>
            <Body>
                <Text className="text-default-500 text-sm">
                    Exceptions to the {user.roleName} role. Leave a permission on Role to follow the role when it changes.
                    {count ? ` ${count} exception${count === 1 ? "" : "s"}.` : " No exceptions."}
                </Text>
                {groups(roles.permissions).map(([group, perms]) => (
                    <View key={group} className="gap-2">
                        <GroupTitle>{group}</GroupTitle>
                        {perms.map(p => {
                            const value = overrides[p.key] === undefined ? "inherit" : overrides[p.key] ? "allow" : "deny";
                            return (
                                <View key={p.key} className="gap-1.5 py-1">
                                    <Text className="text-foreground text-sm">{p.label}</Text>
                                    <Text className="text-default-500 text-xs">{fromRole.has(p.key) ? "Allowed by the role" : "Not in the role"}</Text>
                                    <View className="flex-row bg-default-100 rounded-full p-0.5 self-start">
                                        {options.map(o => (
                                            <Pressable key={o.key} onPress={() => set(p.key, o.key)} accessibilityRole="radio" accessibilityState={{selected: o.key === value}}
                                                       accessibilityLabel={`${p.label}: ${o.label}`}
                                                       className={`h-7 px-4 rounded-full items-center justify-center ${o.key === value ? (o.key === "deny" ? "bg-danger" : o.key === "allow" ? "bg-primary" : "bg-default-300") : ""}`}>
                                                <Text className={`text-xs font-medium ${o.key === value && o.key === "allow" ? "text-primary-foreground" : o.key === value && o.key === "deny" ? "text-danger-foreground" : "text-foreground"}`}>{o.label}</Text>
                                            </Pressable>
                                        ))}
                                    </View>
                                </View>
                            );
                        })}
                    </View>
                ))}
            </Body>
        </Sheet>
    );
}

type Page = "main" | "exceptions" | "share";

function UserSheet({user, roles, isSelf, share, libraries, onClose}: {
    user: PlayarrUser; roles: RolesResponse; isSelf: boolean; share?: PlexShare; libraries: ShareLibrary[]; onClose: () => void;
}) {
    const update = useUpdateUser();
    const [page, setPage] = useState<Page>("main");
    const locked = user.kind === "owner" || isSelf;
    const defaultRole = roles.roles.find(r => r.id === roles.defaultRoleId);
    const exceptions = Object.keys(user.overrides).length;
    const kind = KIND[user.kind] ?? KIND.shared;
    if (page === "exceptions") return <ExceptionsSheet user={user} roles={roles} onBack={() => setPage("main")}/>;
    if (page === "share" && share) return <ShareSheet share={share} name={user.title} libraries={libraries} onClose={() => setPage("main")}/>;
    return (
        <Sheet isOpen onClose={onClose} title={user.title}>
            <Body>
                <View className="flex-row items-center gap-3">
                    <Avatar uri={user.thumb} name={user.title} size={48}/>
                    <View className="flex-1 gap-0.5">
                        <View className="flex-row items-center gap-1.5">
                            <Icon icon={kind.icon} size={14} color={colors.default[500]}/>
                            <Text className="text-default-500 text-xs">{kind.label}{isSelf ? " · you" : ""}</Text>
                        </View>
                        {user.email ? <Text className="text-default-500 text-xs" numberOfLines={1}>{user.email}</Text> : null}
                        <Text className="text-default-500 text-xs">{user.disabled ? "Access off" : seen(user.lastSeen)}</Text>
                    </View>
                </View>
                {locked ? (
                    <Line title="Role" detail={user.kind === "owner" ? "The Plex server owner can always do everything." : "You can't change your own role."}
                          right={<Chip>{user.roleName}</Chip>}/>
                ) : (
                    <View className="gap-2">
                        <GroupTitle>Role</GroupTitle>
                        <Pick disabled={update.isPending} value={user.assignedRoleId ?? "__default"}
                              onChange={key => key !== (user.assignedRoleId ?? "__default")
                                  && update.mutate({id: user.id, title: user.title, update: {roleId: key === "__default" ? null : key}})}
                              options={[
                                  {key: "__default", label: `Default (${defaultRole?.name ?? "User"})`, detail: "Follows the role new users get"},
                                  ...roles.roles.filter(r => r.id !== "owner").map(r => ({key: r.id, label: r.name, detail: r.description || undefined})),
                              ]}/>
                    </View>
                )}
                <View className="flex-row items-center gap-3">
                    <View className="flex-1">
                        <Text className="text-foreground text-sm font-medium">Can use Playarr</Text>
                        <Text className="text-default-500 text-xs">{locked ? "Can't be changed" : "Turn off to lock them out without removing them"}</Text>
                    </View>
                    <Toggle value={!user.disabled} disabled={locked || update.isPending}
                            onChange={on => update.mutate({id: user.id, title: user.title, update: {disabled: !on}})}/>
                </View>
                {!locked ? (
                    <View className="gap-2">
                        <Button variant="flat" icon="mdi:tune-variant" onPress={() => setPage("exceptions")}>
                            {exceptions ? `Permission exceptions (${exceptions})` : "Permission exceptions"}
                        </Button>
                        {share ? (
                            <Button variant="flat" icon="mdi:bookshelf" onPress={() => setPage("share")}>
                                {`Libraries: ${share.allLibraries ? "all" : `${share.libraryIds.length} of ${libraries.length}`}`}
                            </Button>
                        ) : null}
                    </View>
                ) : null}
            </Body>
        </Sheet>
    );
}

/** Pick which role new users get. */
function DefaultRoleSheet({roles, onClose}: { roles: RolesResponse; onClose: () => void }) {
    const setDefault = useSetDefaultRole();
    return (
        <Sheet isOpen onClose={onClose} title="New users get">
            <Body>
                <Pick disabled={setDefault.isPending} value={roles.defaultRoleId}
                      options={roles.roles.filter(r => r.id !== "owner").map(r => ({key: r.id, label: r.name, detail: r.description || undefined}))}
                      onChange={id => {
                          const role = roles.roles.find(r => r.id === id);
                          if (role && role.id !== roles.defaultRoleId) setDefault.mutate({roleId: role.id, name: role.name}, {onSuccess: onClose});
                      }}/>
            </Body>
        </Sheet>
    );
}

export function UsersSection() {
    const me = useUser();
    const roles = useRoles();
    const users = useUsers();
    const shares = useShares();
    const sync = useSyncUsers();
    const [search, setSearch] = useState("");
    const [openId, setOpenId] = useState<number | null>(null);
    const [inviting, setInviting] = useState(false);
    const [pickingDefault, setPickingDefault] = useState(false);
    const list = users.data ?? [];
    const shown = useMemo(() => {
        const q = search.trim().toLowerCase();
        return q ? list.filter(u => [u.title, u.username, u.email].some(v => v?.toLowerCase().includes(q))) : list;
    }, [list, search]);
    if (roles.isLoading || users.isLoading) return <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>;
    if (!roles.data) return <Retry title="Couldn't load roles" onRetry={() => void Promise.all([users.refetch(), roles.refetch()])}/>;
    const open = list.find(u => u.id === openId);
    const defaultRole = roles.data.roles.find(r => r.id === roles.data.defaultRoleId);
    const refresh = () => void Promise.all([users.refetch(), roles.refetch(), shares.refetch()]);
    return (
        <>
            <ScrollView contentContainerClassName="gap-5 pt-2 pb-12" keyboardShouldPersistTaps="handled"
                        refreshControl={<RefreshControl refreshing={users.isRefetching} onRefresh={refresh} tintColor={colors.primary.DEFAULT}
                                                        colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/>}>
                <View className="px-4 gap-3">
                    <Input placeholder="Search users" value={search} onChangeText={setSearch} autoCapitalize="none" autoCorrect={false}/>
                    <View className="flex-row gap-2">
                        <View className="flex-1"><Button variant="flat" icon="mdi:account-sync" isLoading={sync.isPending} onPress={() => sync.mutate()}>Find Plex users</Button></View>
                        <View className="flex-1"><Button color="primary" icon="mdi:account-plus" isDisabled={!shares.data} onPress={() => setInviting(true)}>Invite</Button></View>
                    </View>
                    {shares.isError ? <Text className="text-default-500 text-xs">Couldn't read library sharing from plex.tv, so invites and libraries can't be changed right now.</Text> : null}
                </View>
                <Section title="Defaults">
                    <Pressable onPress={() => setPickingDefault(true)} accessibilityRole="button">
                        <Line title="New users get" detail="The role someone has until you pick another" right={
                            <View className="flex-row items-center gap-1">
                                <Text className="text-default-600 text-sm">{defaultRole?.name ?? "User"}</Text>
                                <Icon icon="mdi:chevron-right" size={18} color={colors.default[400]}/>
                            </View>}/>
                    </Pressable>
                </Section>
                <PendingInvites shares={shares.data}/>
                <Section title={`People · ${shown.length}`}>
                    {shown.length === 0 ? (
                        <Empty icon={<Icon icon="mdi:account-search-outline" size={40} color={colors.default[400]}/>}
                               title={list.length === 0 ? "Nobody yet" : "No users match"}
                               text={list.length === 0 ? "Find the people your Plex server is shared with." : undefined}/>
                    ) : (
                        <Divided>{shown.map(u => {
                            const kind = KIND[u.kind] ?? KIND.shared;
                            const exceptions = Object.keys(u.overrides).length;
                            return (
                                <Pressable key={u.id} onPress={() => setOpenId(u.id)} accessibilityRole="button" accessibilityLabel={u.title}
                                           className={`flex-row items-center gap-3 px-4 py-3 ${u.disabled ? "opacity-60" : ""}`}>
                                    <Avatar uri={u.thumb} name={u.title}/>
                                    <View className="flex-1 gap-0.5">
                                        <Text className="text-foreground text-sm font-medium" numberOfLines={1}>
                                            {u.title}{u.id === me.id ? <Text className="text-default-500 font-normal"> (you)</Text> : null}
                                        </Text>
                                        <Text className="text-default-500 text-xs" numberOfLines={1}>
                                            {kind.label}{u.email ? ` · ${u.email}` : ""}
                                        </Text>
                                        <Text className="text-default-500 text-xs">{u.disabled ? "Access off" : seen(u.lastSeen)}</Text>
                                    </View>
                                    <View className="items-end gap-1">
                                        <Text className="text-default-600 text-xs">{u.roleName}</Text>
                                        {exceptions ? <Chip icon="mdi:tune-variant">{String(exceptions)}</Chip> : null}
                                    </View>
                                </Pressable>
                            );
                        })}</Divided>
                    )}
                </Section>
            </ScrollView>
            {open ? (
                <UserSheet key={open.id} user={open} roles={roles.data} isSelf={open.id === me.id} libraries={shares.data?.libraries ?? []}
                           share={shares.data?.shares.find(s => s.userId === open.id)} onClose={() => setOpenId(null)}/>
            ) : null}
            {inviting && shares.data ? <InviteSheet libraries={shares.data.libraries} onClose={() => setInviting(false)}/> : null}
            {pickingDefault ? <DefaultRoleSheet roles={roles.data} onClose={() => setPickingDefault(false)}/> : null}
        </>
    );
}
