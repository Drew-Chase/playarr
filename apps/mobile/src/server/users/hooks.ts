// The Users group's data: the same queries and cache keys as the web's
// hooks/useUsers.ts, with toasts from @playarr/ui-native.
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Alert} from "react-native";
import {type RoleInput, type ShareRestrictions, sharesApi, type UserUpdate, usersApi} from "@playarr/core";
import {toast} from "@playarr/ui-native";

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Ask before doing something that can't be taken back or that changes who may do what. */
export function confirm(title: string, message: string, action: string, onConfirm: () => void) {
    Alert.alert(title, message, [
        {text: "Cancel", style: "cancel"},
        {text: action, style: "destructive", onPress: onConfirm},
    ]);
}

export const useUsers = () => useQuery({queryKey: ["users", "list"], queryFn: usersApi.list});
export const useRoles = () => useQuery({queryKey: ["users", "roles"], queryFn: usersApi.roles});
/** Who the Plex server is shared with, pending invites and the libraries there are. */
export const useShares = () => useQuery({queryKey: ["users", "shares"], queryFn: sharesApi.list, staleTime: 60_000});

/** The audit log, newest first, a page at a time. */
export function useAuditLog() {
    return useInfiniteQuery({
        queryKey: ["users", "audit", "infinite"],
        queryFn: ({pageParam}) => usersApi.audit(pageParam),
        initialPageParam: 1,
        getNextPageParam: last => last.page * last.pageSize < last.total ? last.page + 1 : undefined,
    });
}

/** Every users mutation refreshes the users, roles, shares and audit queries. */
function useUsersMutation<A>(fn: (args: A) => Promise<unknown>, success: (args: A) => string, failure: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: fn,
        onSuccess: (_, args) => {
            toast.success(success(args));
            void qc.invalidateQueries({queryKey: ["users"]});
        },
        onError: e => toast.error(`${failure}: ${errorText(e)}`),
    });
}

export function useUpdateUser() {
    return useUsersMutation(
        ({id, update}: { id: number; title: string; update: UserUpdate }) => usersApi.update(id, update),
        ({title, update}) => update.disabled === true ? `Turned off ${title}'s access`
            : update.disabled === false ? `Turned on ${title}'s access` : `Updated ${title}`,
        "Couldn't change this user",
    );
}

export function useSyncUsers() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: usersApi.sync,
        onSuccess: r => {
            const found = r.added > 0 ? `Found ${r.found} Plex users, ${r.added} new` : `Found ${r.found} Plex users, none new`;
            toast.success(r.warnings?.length ? `${found}. ${r.warnings.join(" ")}` : found);
            void qc.invalidateQueries({queryKey: ["users"]});
        },
        onError: e => toast.error(`Couldn't read users from Plex: ${errorText(e)}`),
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
