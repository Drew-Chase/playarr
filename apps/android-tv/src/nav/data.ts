// What the top bar shows, from the server (useLiveNav) or made up for
// looking around before signing in (useSampleNav), so the whole bar,
// dropdown and menus can be tried without a server. Permissions hide what
// the web's bar hides for the same person.
import {useMemo} from "react";
import {useQuery} from "@tanstack/react-query";
import {navigationLibraries, type Permission, plexApi, requestsApi, serverApi, useLibraries, usePreferences} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {useCan, useParty, useSession} from "@playarr/app-native";
import {usePreview} from "../preview";

export interface NavLibrary {
    key: string;
    title: string;
}

/** A saved library view pinned to the navigation. */
export interface NavView {
    id: string;
    name: string;
    sectionId: string;
}

export interface NavData {
    sample: boolean;
    user: { name: string; thumb?: string; server?: string };
    /** Libraries pinned as their own pills, and pinned views. */
    pinned: NavLibrary[];
    views: NavView[];
    /** The other movie and show libraries: one is a pill, several a dropdown. */
    movies: NavLibrary[];
    shows: NavLibrary[];
    /** The dashboard button, and how many people are watching (shown when someone is). */
    activity: { show: boolean; watching: number };
    downloads: { show: boolean; active: number };
    party: {
        inParty: boolean;
        isHost: boolean;
        /** How many are in it, for the bar's party button. */
        people: number;
        leave: () => void;
        close: () => void;
        /** Sample only: act as if in a party once one is created or joined, so Leave can be tried. */
        pretend?: () => void;
    };
    canSwitchProfile: boolean;
    requests: { label: string; waiting: number } | null;
    /** Any part of the Server area: each section inside checks its own permission. */
    server: boolean;
    signOut: { label: string; title: string; message: string; run: () => void };
}

/** Any of these shows the Server entry, as on the phone. */
const SERVER_PERMISSIONS: Permission[] = [
    "dashboard.view", "activity.view", "arr.manage", "libraries.manage", "indexers.search", "users.manage", "settings.manage",
];

export function useLiveNav(): NavData {
    const can = useCan();
    const {state, signOut} = useSession();
    const party = useParty();
    const user = state.status === "signed-in" ? state.user : null;
    const guest = !!user?.isGuest;
    const libraries = useLibraries();
    const prefs = usePreferences(!guest);
    const showActivity = can("activity.view") || can("dashboard.view");
    const showDownloads = can("activity.view");
    // The web's polling: sessions every 10 s, downloads every 5 s, only for people who see them
    const sessions = useQuery({
        queryKey: ["plex", "sessions"], queryFn: plexApi.nowPlaying, enabled: can("dashboard.view"),
        refetchInterval: 10_000, retry: false,
    });
    const downloads = useQuery({queryKey: ["downloads"], queryFn: serverApi.downloads, enabled: showDownloads, refetchInterval: 5_000});
    const profiles = useQuery({
        queryKey: ["auth", "profiles", user?.id], queryFn: plexApi.getProfiles, enabled: !!user && !guest, staleTime: 10 * 60_000,
    });
    const manages = can("requests.manage");
    const asks = can("arr.request");
    const summary = useQuery({
        queryKey: ["requests", "summary"], queryFn: requestsApi.summary, enabled: manages || asks, refetchInterval: 60_000,
    });

    const {pinned, unpinned} = navigationLibraries(libraries.data, prefs.navigation);
    const nav = (l: { key: string; title: string }): NavLibrary => ({key: l.key, title: l.title});
    return {
        sample: false,
        user: {name: user?.title || user?.username || "", thumb: user?.thumb || undefined,
            server: state.status === "signed-in" ? state.server.name ?? state.server.url : undefined},
        // Movies and shows only: Playarr leaves music, photo and home video libraries out
        pinned: pinned.filter(l => l.type === "movie" || l.type === "show").map(nav),
        views: prefs.views.filter(v => v.pinned && libraries.data?.some(l => l.key === v.sectionId))
            .map(v => ({id: v.id, name: v.name, sectionId: v.sectionId})),
        movies: unpinned.filter(l => l.type === "movie").map(nav),
        shows: unpinned.filter(l => l.type === "show").map(nav),
        activity: {show: showActivity, watching: sessions.data?.length ?? 0},
        downloads: {show: showDownloads, active: downloads.data?.queue.filter(i => i.status !== "paused").length ?? 0},
        party: {
            inParty: !!party.room, isHost: party.isHost, people: party.room?.participants.length ?? 0,
            leave: () => {
                party.leave();
                toast("Left the watch party");
            },
            close: () => void party.close().then(() => toast.success("Watch party ended"), (e: Error) => toast.error(e.message)),
        },
        canSwitchProfile: (profiles.data?.length ?? 0) > 1,
        requests: manages || asks ? {label: manages ? "Requests" : "My requests", waiting: summary.data?.pending ?? 0} : null,
        server: SERVER_PERMISSIONS.some(p => can(p)),
        signOut: {
            label: "Sign out", title: "Sign out of Playarr?",
            message: "This TV forgets its sign-in. You can pair it again from the web or the phone app.",
            run: () => void signOut(),
        },
    };
}

/** Two movie libraries (so Movies is a dropdown), one show library, someone watching and downloads running. */
const SAMPLE_MOVIES: NavLibrary[] = [{key: "sample-movies", title: "Movies"}, {key: "sample-movies-4k", title: "Movies in 4K"}];
const SAMPLE_SHOWS: NavLibrary[] = [{key: "sample-shows", title: "TV Shows"}];

export function useSampleNav(): NavData {
    const {setPreviewing, inParty, setInParty} = usePreview();
    return useMemo(() => ({
        sample: true,
        user: {name: "Sample viewer", server: "Sample titles"},
        pinned: [],
        views: [],
        movies: SAMPLE_MOVIES,
        shows: SAMPLE_SHOWS,
        activity: {show: true, watching: 2},
        downloads: {show: true, active: 3},
        party: {
            inParty, isHost: true, people: inParty ? 2 : 0,
            pretend: () => setInParty(true),
            leave: () => {
                setInParty(false);
                toast("Left the sample party");
            },
            close: () => {
                setInParty(false);
                toast("Closed the sample party");
            },
        },
        canSwitchProfile: true,
        requests: {label: "Requests", waiting: 2},
        server: true,
        signOut: {
            label: "Stop looking around", title: "Stop looking around?",
            message: "Playarr goes back to connecting this TV to your server.",
            // Home's guard closes with it and sends the TV back to /connect
            run: () => setPreviewing(false),
        },
    }), [inParty, setInParty, setPreviewing]);
}
