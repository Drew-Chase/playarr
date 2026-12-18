// The app's connection to Playarr: which server, the device token, and who
// is signed in. The server's address and the token are kept in secure
// storage (Keychain on iOS, Keystore-backed on Android), and @playarr/core is
// configured from them so every request goes to that server, signed.
// Shared by the phone and the TV: each app says what device it is.
import {createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState} from "react";
import * as SecureStore from "expo-secure-store";
import {useQueryClient} from "@tanstack/react-query";
import {ApiError, apiFetch, authHeaders, configureCore, type PlexUser, plexApi} from "@playarr/core";
import {rememberServer} from "./recentServers";

export interface Server {
    /** Address without a trailing slash or /api, such as http://192.168.1.10:3698. */
    url: string;
    name?: string;
    version?: string;
}

export type SessionState =
    | { status: "loading" }
    | { status: "no-server" }
    /**
     * `offline`: this device still holds a token, but who it belongs to
     * couldn't be loaded (the server was down or unreachable). refreshUser
     * tries it again; pairing anew would make a second device.
     */
    | { status: "signed-out"; server: Server; offline?: boolean }
    | { status: "signed-in"; server: Server; user: PlexUser };

/** What this device tells Playarr about itself, and how messages name it. */
export interface DeviceInfo {
    /** The name it shows in Playarr's Devices list. */
    name: string;
    /** The platform it reports: "android", "ios", "android-tv"… */
    platform: string;
    /** How messages name it, as in "Check that your phone is on the same network". */
    noun: string;
}

interface Session {
    state: SessionState;
    /** The device this app runs on, as the app described it. */
    device: DeviceInfo;
    /** Use this server from now on (after checking it); signs out of the previous one. */
    chooseServer: (server: Server) => Promise<void>;
    /** Keep a device token the server issued, and load who it belongs to; true once signed in. */
    signIn: (token: string) => Promise<boolean>;
    /** Use a server and sign in to it at once, with a token it issued (a scanned connect code). */
    connectWithToken: (server: Server, token: string) => Promise<void>;
    /** End this device's sign-in on the server and forget the token. */
    signOut: () => Promise<void>;
    /** Forget the server too, to connect to another one. */
    forgetServer: () => Promise<void>;
    /** Reload the signed-in user, after switching profiles for example, or retry an offline token; true once signed in. */
    refreshUser: () => Promise<boolean>;
}

const KEY_SERVER = "playarr.server";
const KEY_TOKEN = "playarr.token";
const KEY_INSTALL = "playarr.install";

let token: string | null = null;

function configure(server: Server | null, installId: string) {
    configureCore({
        baseUrl: server ? `${server.url}/api` : "/api",
        token: () => token,
        credentials: "omit",
        sessionId: installId,
        // There is no page unload in an app: a plain request that isn't waited for.
        beacon: (url, body) => {
            void fetch(url, {
                method: "POST",
                body,
                headers: {"Content-Type": "application/json", ...authHeaders()},
            }).catch(() => {});
        },
    });
}

function randomId(): string {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, ch => {
        const r = Math.random() * 16 | 0;
        return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
}

const SessionContext = createContext<Session | null>(null);

/**
 * The session for the app. `device` should be a constant (it is part of the
 * context value); `beforeSignOut` runs while the device is still signed in,
 * such as dropping its push token.
 */
export function SessionProvider({children, device, beforeSignOut}: {
    children: ReactNode;
    device: DeviceInfo;
    beforeSignOut?: () => Promise<unknown>;
}) {
    const queryClient = useQueryClient();
    const [state, setState] = useState<SessionState>({status: "loading"});
    const [installId, setInstallId] = useState("");

    const loadUser = useCallback(async (server: Server): Promise<boolean> => {
        try {
            const user = await plexApi.getUser();
            setState({status: "signed-in", server, user});
            return true;
        } catch (err) {
            if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
                token = null;
                await SecureStore.deleteItemAsync(KEY_TOKEN);
            }
            // Offline or the server is down: still show it as the chosen server, and say the token is kept.
            setState({status: "signed-out", server, offline: !!token});
            return false;
        }
    }, []);

    useEffect(() => {
        void (async () => {
            let id = await SecureStore.getItemAsync(KEY_INSTALL);
            if (!id) {
                id = randomId();
                await SecureStore.setItemAsync(KEY_INSTALL, id);
            }
            setInstallId(id);
            const saved = await SecureStore.getItemAsync(KEY_SERVER);
            const server: Server | null = saved ? JSON.parse(saved) : null;
            token = await SecureStore.getItemAsync(KEY_TOKEN);
            configure(server, id);
            if (!server) setState({status: "no-server"});
            else if (!token) setState({status: "signed-out", server});
            else await loadUser(server);
        })();
    }, [loadUser]);

    const signOut = useCallback(async () => {
        if (token) {
            // The app's own sign-out work (the phone drops its push token); logging out does that too, this covers a logout that fails.
            await beforeSignOut?.().catch(() => {});
            await apiFetch("/auth/logout", {method: "POST"}).catch(() => {});
        }
        token = null;
        await SecureStore.deleteItemAsync(KEY_TOKEN);
        queryClient.clear();
        // Also clears `offline`: there is no token left to retry
        setState(s => (s.status === "signed-in" || s.status === "signed-out" ? {status: "signed-out", server: s.server} : s));
    }, [beforeSignOut, queryClient]);

    const chooseServer = useCallback(async (server: Server) => {
        if (token) await signOut();
        await SecureStore.setItemAsync(KEY_SERVER, JSON.stringify(server));
        void rememberServer(server);
        configure(server, installId);
        queryClient.clear();
        setState({status: "signed-out", server});
    }, [installId, queryClient, signOut]);

    const signIn = useCallback(async (newToken: string) => {
        if (state.status === "loading" || state.status === "no-server") return false;
        token = newToken;
        await SecureStore.setItemAsync(KEY_TOKEN, newToken);
        queryClient.clear();
        return loadUser(state.server);
    }, [loadUser, queryClient, state]);

    const connectWithToken = useCallback(async (server: Server, newToken: string) => {
        if (token) await signOut();
        await SecureStore.setItemAsync(KEY_SERVER, JSON.stringify(server));
        void rememberServer(server);
        configure(server, installId);
        token = newToken;
        await SecureStore.setItemAsync(KEY_TOKEN, newToken);
        queryClient.clear();
        await loadUser(server);
    }, [installId, loadUser, queryClient, signOut]);

    const forgetServer = useCallback(async () => {
        await signOut();
        await SecureStore.deleteItemAsync(KEY_SERVER);
        configure(null, installId);
        setState({status: "no-server"});
    }, [installId, signOut]);

    const refreshUser = useCallback(async () => {
        if (state.status !== "signed-in" && state.status !== "signed-out") return false;
        // Signed out with no token: nothing to load
        if (!token) return false;
        queryClient.clear();
        return loadUser(state.server);
    }, [loadUser, queryClient, state]);

    const value = useMemo(
        () => ({state, device, chooseServer, signIn, connectWithToken, signOut, forgetServer, refreshUser}),
        [state, device, chooseServer, signIn, connectWithToken, signOut, forgetServer, refreshUser],
    );
    return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
    const s = useContext(SessionContext);
    if (!s) throw new Error("useSession outside SessionProvider");
    return s;
}

/** The signed-in user; only for screens behind the sign-in. */
export function useUser(): PlexUser {
    const {state} = useSession();
    if (state.status !== "signed-in") throw new Error("useUser while signed out");
    return state.user;
}

/** Whether the signed-in user may do something, like the web's useAuth().can(). */
export function useCan() {
    const {state} = useSession();
    return (permission: string) =>
        state.status === "signed-in" &&
        (!!state.user.isAdmin || (state.user.permissions as string[] | undefined)?.includes(permission) === true);
}

/** The headers an image request needs (artwork is behind the sign-in). */
export function imageHeaders(): Record<string, string> {
    return authHeaders();
}
