// Push on this phone: while someone is signed in (and push is on here), ask
// for permission to notify, get the Expo push token and register it with the
// server, again whenever the token changes. Signing out ends it on the server
// (SessionProvider's beforeSignOut in app/_layout.tsx). Settings reads the
// state to say why a phone gets no pushes.
import {createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState} from "react";
import {AppState, Platform} from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import {pushApi} from "@playarr/core";
import {useSession} from "@playarr/app-native";
import {setupNotifications} from "./channels";

export type PushStatus =
    /** Not signed in yet, or still finding out. */
    | { state: "idle" }
    /** The web build, or the shared guest account (the server gives guests no pushes). */
    | { state: "unsupported"; reason: "web" | "guest" }
    /** Turned off on this phone. */
    | { state: "off" }
    | { state: "working" }
    | { state: "denied"; canAskAgain: boolean }
    /** This build has no Expo project id or Firebase config, so there is no push token to get. */
    | { state: "not-setup"; detail?: string }
    | { state: "on" }
    | { state: "error"; detail: string };

interface Push {
    status: PushStatus;
    /** Whether push is wanted on this phone (kept on the phone); null until read. */
    enabled: boolean | null;
    setEnabled: (on: boolean) => void;
    /** Try again, after the person allowed notifications in the system settings for example. */
    retry: () => void;
}

const KEY_PUSH = "playarr.push";

const PushContext = createContext<Push | null>(null);

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

/** The Expo project push tokens are issued for, from app.config.js (EAS_PROJECT_ID) or EAS. */
function projectId(): string | undefined {
    const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
    return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? undefined;
}

/** Errors that mean the build can't get push tokens at all, rather than a passing network failure. */
const NOT_SET_UP = /firebase|fcm|google-services|projectid|aps-environment|entitlement|expo go/i;

/** Register this phone; with `ask`, ask for the permission when the system still lets the app ask. */
async function register(ask: boolean): Promise<PushStatus> {
    await setupNotifications();
    // A build that can't get a push token doesn't ask for a permission it can't use.
    const id = projectId();
    if (!id) return {state: "not-setup"};
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain && ask) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) {
        // No point in the server sending what the phone won't show.
        await pushApi.unregister().catch(() => {});
        return {state: "denied", canAskAgain: perm.canAskAgain};
    }
    let token: string;
    try {
        token = (await Notifications.getExpoPushTokenAsync({projectId: id})).data;
    } catch (e) {
        const detail = errorText(e);
        return NOT_SET_UP.test(detail) ? {state: "not-setup", detail} : {state: "error", detail};
    }
    await pushApi.register(token, Platform.OS === "ios" ? "ios" : "android");
    return {state: "on"};
}

export function PushProvider({children}: { children: ReactNode }) {
    const {state} = useSession();
    const signedIn = state.status === "signed-in";
    // Who and where: a new sign-in or another server registers again.
    const account = signedIn ? `${state.server.url}|${state.user.id}` : null;
    const guest = signedIn && !!state.user.isGuest;
    const [enabled, setEnabledState] = useState<boolean | null>(null);
    const [status, setStatus] = useState<PushStatus>({state: "idle"});
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        void SecureStore.getItemAsync(KEY_PUSH).then(v => setEnabledState(v !== "off"), () => setEnabledState(true));
    }, []);

    useEffect(() => {
        if (!account || enabled === null) {
            setStatus({state: "idle"});
            return;
        }
        if (Platform.OS === "web" || guest) {
            setStatus({state: "unsupported", reason: Platform.OS === "web" ? "web" : "guest"});
            return;
        }
        if (!enabled) {
            setStatus({state: "off"});
            void pushApi.unregister().catch(() => {});
            return;
        }
        let cancelled = false;
        let denied = false;
        const run = (ask = true) => {
            setStatus({state: "working"});
            register(ask).then(
                s => {
                    denied = s.state === "denied";
                    if (!cancelled) setStatus(s);
                },
                e => !cancelled && setStatus({state: "error", detail: errorText(e)}),
            );
        };
        run();
        // The device's own token changed (reinstall, FCM rotation): its Expo token may have too.
        const sub = Notifications.addPushTokenListener(() => run());
        // Back from the system settings after allowing notifications there: register without
        // waiting for "Check again". Only then, so coming back to the app never asks again.
        const back = AppState.addEventListener("change", next => {
            if (next === "active" && denied) run(false);
        });
        return () => {
            cancelled = true;
            sub.remove();
            back.remove();
        };
    }, [account, guest, enabled, attempt]);

    const setEnabled = useCallback((on: boolean) => {
        setEnabledState(on);
        void SecureStore.setItemAsync(KEY_PUSH, on ? "on" : "off");
    }, []);
    const retry = useCallback(() => setAttempt(n => n + 1), []);

    const value = useMemo(() => ({status, enabled, setEnabled, retry}), [status, enabled, setEnabled, retry]);
    return <PushContext.Provider value={value}>{children}</PushContext.Provider>;
}

export function usePush(): Push {
    const p = useContext(PushContext);
    if (!p) throw new Error("usePush outside PushProvider");
    return p;
}
