import {api} from "@playarr/core";
import type {AuditEntry, Permission, PlayarrUser, RolesResponse, ShareRestrictions, SharesResponse} from "@playarr/core";

export interface UserUpdate {
    /** null puts the user back on the default role. */
    roleId?: string | null;
    disabled?: boolean;
    /** Replaces every per-user exception. */
    overrides?: Partial<Record<Permission, boolean>>;
}

export interface RoleInput {
    name: string;
    description: string;
    permissions: Permission[];
}

/** `/api/plex/shares`: who the Plex server is shared with (needs `users.manage`). */
export const sharesApi = {
    list: () => api.get<SharesResponse>("/plex/shares"),
    invite: (invitee: string, libraryIds: number[]) => api.post<{ success: boolean }>("/plex/shares", {invitee, libraryIds}),
    update: (id: number, libraryIds: number[], restrictions?: ShareRestrictions, allowDownloads?: boolean) =>
        api.put<{ success: boolean }>(`/plex/shares/${id}`, {libraryIds, restrictions, allowDownloads}),
    remove: (id: number) => api.delete<{ success: boolean }>(`/plex/shares/${id}`),
    cancelInvite: (id: string) => api.delete<{ success: boolean }>(`/plex/shares/invites/${encodeURIComponent(id)}`),
};

/** `/api/users`: users, roles and the audit log (needs `users.manage`). */
export const usersApi = {
    list: () => api.get<PlayarrUser[]>("/users"),
    sync: () => api.post<{ found: number; added: number; warnings: string[] }>("/users/sync"),
    update: (id: number, update: UserUpdate) => api.put<{ ok: boolean }>(`/users/${id}`, update),
    roles: () => api.get<RolesResponse>("/users/roles"),
    createRole: (role: RoleInput) => api.post<{ id: string }>("/users/roles", role),
    updateRole: (id: string, role: RoleInput) => api.put<{ ok: boolean }>(`/users/roles/${encodeURIComponent(id)}`, role),
    deleteRole: (id: string) => api.delete<{ ok: boolean }>(`/users/roles/${encodeURIComponent(id)}`),
    setDefaultRole: (roleId: string) => api.put<{ ok: boolean }>("/users/default-role", {roleId}),
    audit: (page: number, pageSize = 50) =>
        api.get<{ page: number; pageSize: number; total: number; records: AuditEntry[] }>(`/users/audit?page=${page}&pageSize=${pageSize}`),
};
