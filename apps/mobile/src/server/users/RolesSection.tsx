// Roles: what each kind of person may do. Preset roles are read-only (copy
// one to change it); custom roles can be edited, deleted and made the default.
import {useState} from "react";
import {ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View} from "react-native";
import type {Permission, PermissionInfo, PlayarrRole} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, Sheet} from "@playarr/ui-native";
import {Divided, Section} from "../ui";
import {Body, GroupTitle, groups, Retry, Toggle} from "./kit";
import {confirm} from "./confirm";
import {useDeleteRole, useRoles, useSaveRole, useSetDefaultRole} from "@playarr/app-native";

type Draft = Partial<PlayarrRole> & { copyOf?: string };

/** Open a role to read or edit what it allows; a new role or a copy starts from a draft. */
function RoleSheet({role, defaultRoleId, catalog, onClose, onCopy}: {
    role: Draft; defaultRoleId: string; catalog: PermissionInfo[]; onClose: () => void; onCopy: (copy: Draft) => void;
}) {
    const save = useSaveRole();
    const remove = useDeleteRole();
    const setDefault = useSetDefaultRole();
    const existing = !!role.id;
    const readOnly = existing && !!role.preset;
    const editing = existing && !role.preset;
    const [name, setName] = useState(role.copyOf ? `${role.copyOf} (copy)` : role.name ?? "");
    const [description, setDescription] = useState(role.description ?? "");
    const [perms, setPerms] = useState<Set<Permission>>(new Set(role.permissions ?? []));
    const toggle = (p: Permission, on: boolean) => {
        const next = new Set(perms);
        if (on) next.add(p); else next.delete(p);
        setPerms(next);
    };
    const title = readOnly ? role.name : editing ? `Edit ${role.name}` : "New role";
    return (
        <Sheet isOpen onClose={onClose} title={title}
               actions={readOnly ? <Button variant="light" onPress={onClose}>Close</Button> : <>
                   <Button variant="light" onPress={onClose}>Cancel</Button>
                   <Button color="primary" isDisabled={!name.trim()} isLoading={save.isPending}
                           onPress={() => save.mutate({id: editing ? role.id : undefined, role: {name: name.trim(), description: description.trim(), permissions: [...perms]}},
                               {onSuccess: onClose})}>{editing ? "Save" : "Create role"}</Button>
               </>}>
            <Body>
                {readOnly ? (
                    <Text className="text-default-500 text-sm">{role.description || "No description"} Preset roles can't be changed; make a copy to adjust one.</Text>
                ) : (
                    <>
                        <Input label="Name" placeholder="Curator" value={name} onChangeText={setName} maxLength={40}/>
                        <Input label="Description" placeholder="What people with this role look after" value={description} onChangeText={setDescription}
                               maxLength={200} multiline/>
                    </>
                )}
                {existing && role.id !== "owner" ? (
                    <View className="flex-row flex-wrap gap-2">
                        <Button size="sm" variant="flat" icon="mdi:content-copy"
                                onPress={() => onCopy({permissions: role.permissions, description: role.description, copyOf: role.name})}>Make a copy</Button>
                        {role.id !== defaultRoleId ? (
                            <Button size="sm" variant="flat" color="primary" icon="mdi:account-star-outline" isLoading={setDefault.isPending}
                                    onPress={() => setDefault.mutate({roleId: role.id!, name: role.name!}, {onSuccess: onClose})}>Make default</Button>
                        ) : <Chip color="primary">Default</Chip>}
                    </View>
                ) : null}
                {groups(catalog).map(([group, items]) => (
                    <View key={group} className="gap-2">
                        <GroupTitle>{group}</GroupTitle>
                        {items.map(p => (
                            <View key={p.key} className="flex-row items-center gap-3 py-1">
                                <View className="flex-1">
                                    <Text className="text-foreground text-sm">{p.label}</Text>
                                    <Text className="text-default-500 text-xs">{p.description}</Text>
                                </View>
                                <Toggle value={perms.has(p.key)} disabled={readOnly} onChange={on => toggle(p.key, on)}/>
                            </View>
                        ))}
                    </View>
                ))}
                {editing ? (
                    <Button variant="flat" color="danger" icon="mdi:delete-outline" isLoading={remove.isPending}
                            onPress={() => confirm(`Delete ${role.name}?`,
                                `${role.userCount ? `${role.userCount} ${role.userCount === 1 ? "user moves" : "users move"} to the default role.` : "Nobody has this role."}${role.id === defaultRoleId ? " New users will get the User role." : ""} This can't be undone.`,
                                "Delete role", () => remove.mutate({id: role.id!, name: role.name!}, {onSuccess: onClose}))}>Delete role</Button>
                ) : null}
            </Body>
        </Sheet>
    );
}

export function RolesSection() {
    const {data, isLoading, isRefetching, refetch} = useRoles();
    const [open, setOpen] = useState<Draft | null>(null);
    if (isLoading) return <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>;
    if (!data) return <Retry title="Couldn't load roles" onRetry={() => void refetch()}/>;
    const labels = new Map(data.permissions.map(p => [p.key, p.label]));
    const total = data.permissions.length;
    return (
        <>
            <ScrollView contentContainerClassName="gap-5 pt-2 pb-12"
                        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={colors.primary.DEFAULT}
                                                        colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/>}>
                <View className="px-4">
                    <Button color="primary" icon="mdi:plus" onPress={() => setOpen({permissions: []})}>New role</Button>
                </View>
                <Section title={`Roles · ${data.roles.length}`}>
                    <Divided>{data.roles.map(r => (
                        <Pressable key={r.id} onPress={() => setOpen(r)} accessibilityRole="button" accessibilityLabel={r.name} className="px-4 py-3 gap-1.5">
                            <View className="flex-row items-center gap-2">
                                <Text className="text-foreground text-sm font-semibold">{r.name}</Text>
                                {r.preset ? <Chip>Preset</Chip> : null}
                                {r.id === data.defaultRoleId ? <Chip color="primary">Default</Chip> : null}
                                <View className="flex-1"/>
                                <Icon icon="mdi:chevron-right" size={18} color={colors.default[400]}/>
                            </View>
                            <Text className="text-default-500 text-xs">{r.description || "No description"}</Text>
                            <Text className="text-default-500 text-xs">
                                {r.userCount} {r.userCount === 1 ? "user" : "users"} · {r.permissions.length === total ? "every permission" : `${r.permissions.length} of ${total} permissions`}
                            </Text>
                            {r.permissions.length > 0 && r.permissions.length < total ? (
                                <Text className="text-default-400 text-xs" numberOfLines={2}>{r.permissions.map(p => labels.get(p) ?? p).join(", ")}</Text>
                            ) : null}
                        </Pressable>
                    ))}</Divided>
                </Section>
            </ScrollView>
            {open ? (
                <RoleSheet key={open.id ?? (open.copyOf ? `copy-${open.copyOf}` : "new")} role={open} defaultRoleId={data.defaultRoleId}
                           catalog={data.permissions} onClose={() => setOpen(null)} onCopy={setOpen}/>
            ) : null}
        </>
    );
}
