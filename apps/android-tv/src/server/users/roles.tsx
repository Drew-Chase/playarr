// Roles on the TV, the phone's RolesSection (the web's Roles tab): what each
// kind of person may do. OK on a role opens it in the section's place. Preset
// roles are read-only (copy one to change it); custom roles can be renamed,
// their permissions switched (saved with Save), made the default, and deleted
// after a confirm. Needs users.manage.
import {useState} from "react";
import type {Permission, PermissionInfo, PlayarrRole} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {permissionGroups, useDeleteRole, useRoles, useSaveRole, useSetDefaultRole} from "@playarr/app-native";
import {Failed, Group, InfoRow, Loading, Note, Row, SaveBar, SectionPage, TextRow, ToggleRow, useConfirm} from "../kit";
import {FocusTextRow, Line, useLeaveGuard, usePage} from "../arr/ui";

type Draft = Partial<PlayarrRole> & { copyOf?: string };

const sameSet = (a: Permission[], b: Set<Permission>) => a.length === b.size && a.every(p => b.has(p));

/** A role to read or edit; a new role or a copy starts from a draft. Back leaves it. */
function RolePage({role, defaultRoleId, catalog, onClose, onCopy}: {
    role: Draft; defaultRoleId: string; catalog: PermissionInfo[]; onClose: () => void; onCopy: (copy: Draft) => void;
}) {
    const save = useSaveRole();
    const remove = useDeleteRole();
    const setDefault = useSetDefaultRole();
    const confirm = useConfirm();
    const existing = !!role.id;
    const readOnly = existing && !!role.preset;
    const editing = existing && !role.preset;
    const startName = role.copyOf ? `${role.copyOf} (copy)` : role.name ?? "";
    const [name, setName] = useState(startName);
    const [description, setDescription] = useState(role.description ?? "");
    const [perms, setPerms] = useState<Set<Permission>>(new Set(role.permissions ?? []));
    const toggle = (p: Permission, on: boolean) => {
        const next = new Set(perms);
        if (on) next.add(p); else next.delete(p);
        setPerms(next);
    };
    const changed = name !== (role.name ?? "") || description !== (role.description ?? "") || !sameSet(role.permissions ?? [], perms);
    // A new role or a copy is unsaved until it is created
    const dirty = !readOnly && (!existing || changed);
    // Back asks only when something was changed since the page opened (a fresh copy has nothing to lose)
    const touched = !readOnly && (name !== startName || description !== (role.description ?? "") || !sameSet(role.permissions ?? [], perms));
    const guard = useLeaveGuard(touched, onClose);
    const title = readOnly ? role.name ?? "" : editing ? `Edit ${role.name}` : role.copyOf ? `Copy of ${role.copyOf}` : "New role";
    // Make a copy and Make default leave this page: with unsaved edits, ask first as Back does
    const leaving = (go: () => void) => (touched ? confirm.ask({
        title: "Discard unsaved changes?", message: "What you changed here isn't saved yet.", confirmLabel: "Discard", onConfirm: go,
    }) : go());
    const discard = () => {
        if (!existing) return onClose();
        setName(startName);
        setDescription(role.description ?? "");
        setPerms(new Set(role.permissions ?? []));
    };

    return (
        <SectionPage title={title}
                     description={readOnly ? `${role.description || "No description."} Preset roles can't be changed; make a copy to adjust one.` : undefined}
                     footer={readOnly ? undefined : (
                         <SaveBar dirty={dirty} saving={save.isPending} label={editing ? "Save" : "Create role"} canSave={!!name.trim()}
                                  problem={!name.trim() ? "Give the role a name" : undefined} onDiscard={discard}
                                  onSave={() => save.mutate({id: editing ? role.id : undefined, role: {name: name.trim(), description: description.trim(), permissions: [...perms]}},
                                      {onSuccess: onClose})}/>
                     )}>
            <Group>
                {/* Focus starts on the first row as the page opens */}
                {readOnly ? (
                    <Row label="Permissions" value={`${perms.size} of ${catalog.length}`} chevron={false} hasTVPreferredFocus/>
                ) : (
                    <>
                        <FocusTextRow label="Name" value={name} onChange={setName} placeholder="Curator" maxLength={40} empty="Type a name" hasTVPreferredFocus/>
                        <TextRow label="Description" value={description} onChange={setDescription} placeholder="What people with this role look after"
                                 maxLength={200} empty="None" webPath={false}/>
                    </>
                )}
                {existing && role.id !== "owner" ? (
                    <>
                        <Row label="Make a copy" icon="mdi:content-copy" detail="A new role starting with these permissions"
                             onPress={() => leaving(() => onCopy({permissions: role.permissions, description: role.description, copyOf: role.name}))}/>
                        {role.id !== defaultRoleId ? (
                            <Row label="Make default" icon="mdi:account-star-outline" detail="New users get this role" disabled={setDefault.isPending}
                                 onPress={() => leaving(() => setDefault.mutate({roleId: role.id!, name: role.name!}, {onSuccess: onClose}))}/>
                        ) : <InfoRow label="Default role" icon="mdi:account-star-outline" value="New users get it"/>}
                    </>
                ) : null}
            </Group>
            {permissionGroups(catalog).map(([group, items]) => (
                <Group key={group} title={group}>
                    {items.map(p => (
                        <ToggleRow key={p.key} label={p.label} detail={p.description} value={perms.has(p.key)} disabled={readOnly}
                                   onChange={on => toggle(p.key, on)}/>
                    ))}
                </Group>
            ))}
            {readOnly ? <Note>Preset roles' permissions are shown, not changed. Make a copy to adjust one.</Note> : null}
            {editing ? (
                <Group>
                    <Row label="Delete role" icon="mdi:delete-outline" danger disabled={remove.isPending}
                         onPress={() => confirm.ask({
                             title: `Delete ${role.name}?`,
                             message: `${role.userCount ? `${role.userCount} ${role.userCount === 1 ? "user moves" : "users move"} to the default role.` : "Nobody has this role."}${role.id === defaultRoleId ? " New users will get the User role." : ""} This can't be undone.`,
                             confirmLabel: "Delete role",
                             onConfirm: () => remove.mutate({id: role.id!, name: role.name!}, {onSuccess: onClose}),
                         })}/>
                </Group>
            ) : null}
            {confirm.dialog}
            {guard}
        </SectionPage>
    );
}

export default function Roles() {
    const {data, isLoading, error, refetch} = useRoles();
    const page = usePage<Draft>();
    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!data) return <SectionPage><Failed title="Couldn't load roles" error={error} onRetry={() => void refetch()}/></SectionPage>;
    if (page.page) {
        return <RolePage key={page.page.id ?? (page.page.copyOf ? `copy-${page.page.copyOf}` : "new")} role={page.page} defaultRoleId={data.defaultRoleId}
                         catalog={data.permissions} onClose={page.close} onCopy={copy => page.open(copy, page.back ?? undefined)}/>;
    }
    const labels = new Map(data.permissions.map(p => [p.key, p.label]));
    const total = data.permissions.length;
    return (
        <SectionPage actions={<Button color="primary" icon="mdi:plus" hasTVPreferredFocus={page.focusBack("new")} onPress={() => page.open({permissions: []}, "new")}>New role</Button>}>
            <Group title={`Roles · ${data.roles.length}`}>
                {data.roles.map(r => (
                    <Line key={r.id} title={r.name} subtitle={r.description || "No description"} icon="mdi:shield-account-outline"
                          meta={[`${r.userCount} ${r.userCount === 1 ? "user" : "users"}`,
                              r.permissions.length === total ? "every permission" : `${r.permissions.length} of ${total} permissions`,
                              r.permissions.length > 0 && r.permissions.length < total ? r.permissions.map(p => labels.get(p) ?? p).join(", ") : null]}
                          chips={[r.preset ? {label: "Preset"} : null, r.id === data.defaultRoleId ? {label: "Default", tone: "primary"} : null]}
                          hasTVPreferredFocus={page.focusBack(r.id)} onPress={() => page.open(r, r.id)}/>
                ))}
            </Group>
        </SectionPage>
    );
}
