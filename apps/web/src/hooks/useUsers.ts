import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {sharesApi, usersApi} from "../lib/users.ts";
import type {RoleInput, UserUpdate} from "../lib/users.ts";
import type {ShareRestrictions} from "../lib/types.ts";

const errorText = (e: unknown) => e instanceof Error ? e.message : undefined;

export function useUsers() {
    return useQuery({queryKey: ["users", "list"], queryFn: usersApi.list});
}

export function useRoles(enabled = true) {
    return useQuery({queryKey: ["users", "roles"], queryFn: usersApi.roles, enabled});
}

export function useAuditLog(page: number) {
    return useQuery({
        queryKey: ["users", "audit", page],
        queryFn: () => usersApi.audit(page),
        placeholderData: keepPreviousData,
    });
}

/** Every users mutation refreshes the users, roles and audit queries. */
function useUsersMutation<A>(fn: (args: A) => Promise<unknown>, success: (args: A) => string | null, failure: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: fn,
        onSuccess: (_, args) => {
            const message = success(args);
            if (message) toast.success(message);
            qc.invalidateQueries({queryKey: ["users"]});
        },
        onError: (e) => toast.error(failure, {description: errorText(e)}),
    });
}

export function useUpdateUser() {
    return useUsersMutation(
        ({id, update}: { id: number; title: string; update: UserUpdate }) => usersApi.update(id, update),
        ({title, update}) => update.disabled === true ? `Turned off ${title}'s access`
            : update.disabled === false ? `Turned on ${title}'s access`
                : `Updated ${title}`,
        "Couldn't change this user",
    );
}

export function useSyncUsers() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: usersApi.sync,
        onSuccess: (r) => {
            toast.success(r.added > 0 ? `Found ${r.found} Plex users, ${r.added} new` : `Found ${r.found} Plex users, none new`,
                {description: r.warnings.length ? r.warnings.join(" ") : undefined});
            qc.invalidateQueries({queryKey: ["users"]});
        },
        onError: (e) => toast.error("Couldn't read users from Plex", {description: errorText(e)}),
    });
}

export function useSaveRole() {
    return useUsersMutation(
        ({id, role}: { id?: string; role: RoleInput }) => id ? usersApi.updateRole(id, role) : usersApi.createRole(role),
        ({id, role}) => id ? `Saved ${role.name}` : `Created ${role.name}`,
        "Couldn't save the role",
    );
}

export function useDeleteRole() {
    return useUsersMutation(
        ({id}: { id: string; name: string }) => usersApi.deleteRole(id),
        ({name}) => `Deleted ${name}; its users moved to the default role`,
        "Couldn't delete the role",
    );
}

export function useSetDefaultRole() {
    return useUsersMutation(
        ({roleId}: { roleId: string; name: string }) => usersApi.setDefaultRole(roleId),
        ({name}) => `New users now get the ${name} role`,
        "Couldn't change the default role",
    );
}

/** Who the Plex server is shared with, pending invites and the libraries there are. */
export function useShares() {
    return useQuery({queryKey: ["users", "shares"], queryFn: sharesApi.list, staleTime: 60_000});
}

export function useInviteUser() {
    return useUsersMutation(
        ({invitee, libraryIds}: { invitee: string; libraryIds: number[] }) => sharesApi.invite(invitee, libraryIds),
        ({invitee}) => `Invited ${invitee}`,
        "Couldn't send the invite",
    );
}

export function useUpdateShare() {
    return useUsersMutation(
        ({id, libraryIds, restrictions, allowDownloads}: {
            id: number; name: string; libraryIds: number[]; restrictions?: ShareRestrictions; allowDownloads?: boolean;
        }) => sharesApi.update(id, libraryIds, restrictions, allowDownloads),
        ({name}) => `Updated what ${name} can see`,
        "Couldn't change the libraries",
    );
}

export function useStopSharing() {
    return useUsersMutation(
        ({id}: { id: number; name: string }) => sharesApi.remove(id),
        ({name}) => `Stopped sharing with ${name}`,
        "Couldn't stop sharing",
    );
}

export function useCancelInvite() {
    return useUsersMutation(
        ({id}: { id: string; name: string }) => sharesApi.cancelInvite(id),
        ({name}) => `Cancelled the invite to ${name}`,
        "Couldn't cancel the invite",
    );
}
