import {createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {plexApi} from "@playarr/core";
import {isSignedOut} from "@playarr/core";
import type {Permission, PlexUser, SetupData} from "@playarr/core";

interface AuthContextType {
    user: PlexUser | null;
    isAuthenticated: boolean;
    isAdmin: boolean;
    isGuest: boolean;
    /** Whether the signed-in user has a permission. The server checks again. */
    can: (permission: Permission) => boolean;
    isLoading: boolean;
    setupComplete: boolean | null;
    debugMode: boolean;
    login: () => Promise<{ code: string; id: number }>;
    pollLogin: (id: number) => Promise<boolean>;
    guestLogin: () => Promise<void>;
    logout: () => Promise<void>;
    refresh: () => Promise<void>;
    completeSetup: (data: SetupData) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({children}: { children: ReactNode }) {
    const [user, setUser] = useState<PlexUser | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [setupComplete, setSetupComplete] = useState<boolean | null>(null);
    const [debugMode, setDebugMode] = useState(false);

    // Only an answer that the session is gone signs the user out. A server
    // restart, a network blip or plex.tv being slow keeps the user signed in
    // and tries again a little later.
    const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const attempts = useRef(0);
    const loadedUser = useRef(false);
    const queryClient = useQueryClient();

    const refresh = useCallback(async () => {
        clearTimeout(retry.current);
        try {
            const userData = await plexApi.getUser();
            setUser(userData);
            loadedUser.current = true;
            attempts.current = 0;
            setIsLoading(false);
        } catch (err) {
            if (isSignedOut(err)) {
                // What the last person loaded isn't for the next one
                if (loadedUser.current) queryClient.clear();
                loadedUser.current = false;
                setUser(null);
                setIsLoading(false);
                return;
            }
            // Keep whoever is signed in; on first load, stay on the loading screen.
            if (loadedUser.current) setIsLoading(false);
            const delay = Math.min(15_000, 1_000 * 2 ** attempts.current++);
            retry.current = setTimeout(() => void refresh(), delay);
        }
    }, [queryClient]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let tries = 0;
        const init = async () => {
            try {
                const status = await plexApi.getStatus();
                setSetupComplete(status.setup_complete);
                setDebugMode(status.debug);
                if (status.setup_complete) {
                    await refresh();
                } else {
                    setIsLoading(false);
                }
            } catch {
                // The server isn't answering (restarting, or the network
                // dropped). Wait for it rather than showing setup or sign-in.
                timer = setTimeout(() => void init(), Math.min(15_000, 1_000 * 2 ** tries++));
            }
        };
        void init();
        return () => {
            clearTimeout(timer);
            clearTimeout(retry.current);
        };
    }, [refresh]);

    const login = async () => {
        const pin = await plexApi.requestPin();
        return {code: pin.code, id: pin.id};
    };

    const pollLogin = async (id: number): Promise<boolean> => {
        const result = await plexApi.pollPin(id);
        if (result.claimed) {
            await refresh();
            return true;
        }
        return false;
    };

    const guestLogin = async () => {
        await plexApi.guestLogin();
        await refresh();
    };

    const logout = async () => {
        clearTimeout(retry.current);
        await plexApi.logout();
        loadedUser.current = false;
        setUser(null);
        queryClient.clear();
    };

    const completeSetup = async (data: SetupData) => {
        await plexApi.completeSetup(data);
        setSetupComplete(true);
        await refresh();
    };

    return (
        <AuthContext.Provider
            value={{
                user,
                isAuthenticated: !!user,
                isAdmin: !!user?.isAdmin,
                isGuest: !!user?.isGuest,
                can: (permission: Permission) => !!user?.isAdmin || !!user?.permissions?.includes(permission),
                isLoading,
                setupComplete,
                debugMode,
                login,
                pollLogin,
                guestLogin,
                logout,
                refresh,
                completeSetup,
            }}
        >
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth(): AuthContextType {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error("useAuth must be used within an AuthProvider");
    }
    return context;
}
