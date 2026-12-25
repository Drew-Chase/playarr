import React from "react";
import {BrowserRouter, type Location, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams} from "react-router-dom";
import RequestNotices from "./components/requests/RequestNotices.tsx";
import UpdateNotices from "./components/UpdateNotices.tsx";
import Server from "./pages/Server.tsx";
import ReactDOM from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Toaster} from "sonner";
import {memo, useEffect, useLayoutEffect} from "react";

import "./css/index.css";
import Home from "./pages/Home.tsx";
import Library from "./pages/Library.tsx";
import Detail from "./pages/Detail.tsx";
import PlayerHost from "./components/player/PlayerHost.tsx";
import QueueConflictDialog from "./components/player/QueueConflictDialog.tsx";
import Search from "./pages/Search.tsx";
import TmdbDetail, {DiscoverRedirect} from "./pages/TmdbDetail.tsx";
import TmdbSeason from "./pages/TmdbSeason.tsx";
import Calendar from "./pages/Calendar.tsx";
import Person, {PersonLookup} from "./pages/Person.tsx";
import Playlist from "./pages/Playlist.tsx";
import Collection from "./pages/Collection.tsx";
import Pair from "./pages/Pair.tsx";
import Watchlist from "./pages/Watchlist.tsx";
import Playlists from "./pages/Playlists.tsx";
import Login from "./pages/Login.tsx";
import Setup from "./pages/Setup.tsx";
import AppLayout from "./components/layout/AppLayout.tsx";
import {markAppReady} from "./lib/bootSplash.ts";
import {AuthProvider, useAuth} from "./providers/AuthProvider.tsx";
import {PlayerProvider, usePlayer} from "./providers/PlayerProvider.tsx";
import WatchPartyProvider from "./providers/WatchPartyProvider.tsx";
import {HeroUIProvider} from "@heroui/react";
import {ReactScanComponent} from "./components/ReactScanComponent.tsx";

import {configureCore} from "@playarr/core";

// One Plex playback session per browser tab, kept across reloads of that tab,
// so several viewers in one browser don't conflict. The stop signal uses
// sendBeacon, which survives the page closing. Requests go to /api with the
// session cookie, the package's defaults.
configureCore({
    sessionId: (() => {
        let id = sessionStorage.getItem("playarr-session-id");
        if (!id) {
            id = crypto.randomUUID();
            sessionStorage.setItem("playarr-session-id", id);
        }
        return id;
    })(),
    beacon: (url, body) => navigator.sendBeacon(url, new Blob([body], {type: "application/json"})),
});

function ScrollToTop() {
    // Of the page, not the address: opening the player and coming back leaves the page where it was
    const pathname = usePlayer().page?.pathname;
    // Before paint, and before the new page works out which rows are on screen
    useLayoutEffect(() => {
        window.scrollTo(0, 0);
    }, [pathname]);
    return null;
}

/** Sends the old /activity?tab= and /users?tab= links to their Server section. */
function LegacyServerRedirect() {
    const [params] = useSearchParams();
    const {pathname} = useLocation();
    const tab = params.get("tab");
    const section = pathname === "/users"
        ? (tab === "roles" || tab === "audit" ? tab : "users")
        : ({watching: "now-playing", server: "resources"} as Record<string, string>)[tab ?? ""] ?? tab ?? "";
    const source = params.get("source");
    return <Navigate to={`/server/${section}${source ? `?source=${encodeURIComponent(source)}` : ""}`} replace/>;
}

/**
 * The pages. The player lies over them (PlayerHost), and while it is full size
 * the page under it stays as it was, only hidden.
 */
function AppPages() {
    const {page, playing, isMini} = usePlayer();
    const covered = !!playing && !isMini;
    if (!page) return null;
    return (
        <div
            aria-hidden={covered}
            // Hidden once the player has grown over it, back at once when it shrinks
            style={{visibility: covered ? "hidden" : "visible", transition: covered ? "visibility 0s 500ms" : undefined}}
        >
            <AppRoutes page={page}/>
        </div>
    );
}

/** Memoised: only a new page renders the routes again, not the player opening over them. */
const AppRoutes = memo(function AppRoutes({page}: { page: Location }) {
    return (
        <Routes location={page}>
            <Route element={<AppLayout/>}>
                <Route path="/" element={<Home/>}/>
                <Route path="/library/:key" element={<Library/>}/>
                <Route path="/detail/:id" element={<Detail/>}/>
                <Route path="/search" element={<Search/>}/>
                <Route path="/discover/:mediaType/:tmdbId" element={<DiscoverRedirect/>}/>
                <Route path="/detail/tmdb/tv/:tmdbId/season/:season" element={<TmdbSeason/>}/>
                <Route path="/detail/tmdb/:mediaType/:tmdbId" element={<TmdbDetail/>}/>
                <Route path="/person/lookup" element={<PersonLookup/>}/>
                <Route path="/person/:personId" element={<Person/>}/>
                <Route path="/calendar" element={<Calendar/>}/>
                <Route path="/server/:section?" element={<Server/>}/>
                <Route path="/activity" element={<LegacyServerRedirect/>}/>
                <Route path="/users" element={<LegacyServerRedirect/>}/>
                <Route path="/watchlist" element={<Watchlist/>}/>
                <Route path="/playlists" element={<Playlists/>}/>
                <Route path="/playlist/:id" element={<Playlist/>}/>
                <Route path="/collection/:id" element={<Collection/>}/>
                <Route path="/pair" element={<Pair/>}/>
            </Route>
        </Routes>
    );
});

// Middle-click opens anything marked with data-href in a new tab, like a real link.
const middleClickTarget = (e: MouseEvent) =>
    e.button === 1 ? (e.target as Element).closest<HTMLElement>("[data-href]") : null;

document.addEventListener("mousedown", (e) => {
    // Otherwise the browser starts middle-click autoscroll instead.
    if (middleClickTarget(e)) e.preventDefault();
});

document.addEventListener("auxclick", (e) => {
    const target = middleClickTarget(e);
    if (!target) return;
    e.preventDefault();
    // noopener, as native links do: the new tab must not inherit sessionStorage (watch party room, session id).
    window.open(target.dataset.href, "_blank", "noopener");
});

const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 30_000,
            retry: 1,
        },
    },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
        <BrowserRouter>
            <QueryClientProvider client={queryClient}>
                    <AuthProvider>
                        <PlayerProvider>
                            <WatchPartyProvider>
                                <MainContentRenderer/>
                            </WatchPartyProvider>
                        </PlayerProvider>
                    </AuthProvider>
            </QueryClientProvider>
        </BrowserRouter>
    </React.StrictMode>
);

/** Toasts come up in the mini player's corner: above it while it is there. */
const ABOVE_MINI_PLAYER = {
    offset: {bottom: "calc(var(--mini-player-height) + 2 * var(--mini-player-margin))"},
    mobileOffset: {bottom: "calc(var(--mini-player-height) + 2 * var(--mini-player-margin))"},
};

export function MainContentRenderer() {
    const navigate = useNavigate();
    const {isAuthenticated, isLoading, setupComplete, debugMode} = useAuth();
    const {isMini} = usePlayer();
    const booting = setupComplete === null || isLoading;

    // The boot splash in index.html covers the page until we know what to show
    useEffect(() => {
        // Pages can still hold the splash (see lib/bootSplash.ts) — Home waits for its hero and Continue Watching
        if (!booting) markAppReady();
    }, [booting]);

    // Still checking setup status or user session — the splash is on screen
    if (booting) return null;

    // Server not configured — show setup wizard
    if (!setupComplete) {
        return (
            <HeroUIProvider navigate={navigate}>
                <Toaster richColors position="bottom-right"/>
                <Setup/>
            </HeroUIProvider>
        );
    }

    // Not signed in — show login page
    if (!isAuthenticated) {
        return (
            <HeroUIProvider navigate={navigate}>
                <Toaster richColors position="bottom-right"/>
                <Login/>
            </HeroUIProvider>
        );
    }

    // Fully authenticated — show main app
    return (
        <HeroUIProvider navigate={navigate}>
            {debugMode && <ReactScanComponent/>}
            <ScrollToTop/>
            <Toaster richColors position="bottom-right" {...(isMini ? ABOVE_MINI_PLAYER : {})}/>
            <RequestNotices/>
            <UpdateNotices/>
            <AppPages/>
            <PlayerHost/>
            <QueueConflictDialog/>
        </HeroUIProvider>
    );
}
