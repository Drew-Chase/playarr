import {useCallback, useLayoutEffect, useMemo, useRef, useState} from "react";
import {matchPath, type Location, useLocation, useNavigate, useNavigationType} from "react-router-dom";
import {playerPath} from "../lib/versions.ts";

/** What the player has open. */
export interface PlayTarget {
    id: string;
    /** Id of the version to play, or null for the first one. */
    version: string | null;
    /** Where to start in seconds, or null for the resume point. */
    start: string | null;
}

export interface PlayerOverlay {
    /** What is playing, full size or in the mini player; null when nothing is. */
    playing: PlayTarget | null;
    /** Playing in the corner, over the page. */
    isMini: boolean;
    /** The page under the player; null when the player was opened directly and nothing is under it yet. */
    page: Location | null;
    /** Goes up each time the title that already plays is asked to start over. */
    restarts: number;
    /** Plays a title wherever the player is: a mini player stays mini. Opens the player when nothing plays. */
    openTitle: (id: string, options?: { version?: string | null; start?: number }) => void;
    /** Back to the page, with the video still playing in the corner. */
    minimizePlayer: () => void;
    expandPlayer: () => void;
    /** Stops playing, and leaves the full player if it is open. */
    closePlayer: () => void;
}

/** Marks the navigation that only makes the mini player full size again. */
const EXPAND = {expandPlayer: true};

/**
 * Where the player is. It lies over the app rather than being a page of it:
 * `/player/:id` is its full size, and at every other address whatever was
 * playing goes on in the mini player. So any way out of the full player (Back,
 * a link, the browser's own buttons) minimises it, and only closing it stops it.
 */
export function usePlayerOverlay(signedIn: boolean): PlayerOverlay {
    const location = useLocation();
    const navigate = useNavigate();
    const navigationType = useNavigationType();

    // What goes on playing once the address is no longer the player's
    const [kept, setKept] = useState<PlayTarget | null>(null);
    const keptRef = useRef(kept);
    keptRef.current = kept;

    const urlId = matchPath("/player/:id", location.pathname)?.params.id ?? null;
    const query = new URLSearchParams(location.search);
    const urlVersion = query.get("v");
    const urlStart = query.get("t");
    const fromTarget = useMemo<PlayTarget | null>(() => {
        if (!urlId) return null;
        // A link to the title that already plays, naming no version, means the one playing
        const version = urlVersion ?? (keptRef.current?.id === urlId ? keptRef.current.version : null);
        return {id: urlId, version, start: urlStart};
    }, [urlId, urlVersion, urlStart]);
    const playing = fromTarget ?? kept;

    const pageRef = useRef<Location | null>(null);
    if (!urlId) pageRef.current = location;
    const page = pageRef.current;

    // Whether the browser's Back goes from the player to the page under it
    const openedFromPageRef = useRef(false);
    const lastLocationRef = useRef<Location | null>(null);
    const [restarts, setRestarts] = useState(0);
    useLayoutEffect(() => {
        const last = lastLocationRef.current;
        if (last === location) return;
        lastLocationRef.current = location;
        if (!urlId || navigationType === "REPLACE") return;
        openedFromPageRef.current = navigationType === "PUSH" && !!last && !matchPath("/player/:id", last.pathname);
        // "Start from the beginning" for what already plays
        if (navigationType === "PUSH" && urlStart === "0" && keptRef.current?.id === urlId && !location.state?.expandPlayer) {
            setRestarts(n => n + 1);
        }
    }, [location, navigationType, urlId, urlStart]);

    useLayoutEffect(() => {
        if (!signedIn) setKept(null);
        else if (fromTarget) setKept(fromTarget);
    }, [fromTarget, signedIn]);

    // Through a ref, so the functions stay the same while the address changes
    const now = useRef({urlId, playing, location});
    now.current = {urlId, playing, location};

    const minimizePlayer = useCallback(() => {
        const {urlId, location} = now.current;
        if (!urlId) return;
        if (openedFromPageRef.current) {
            navigate(-1);
            return;
        }
        const under = pageRef.current;
        const from = new URLSearchParams(location.search).get("from");
        navigate(under ? under.pathname + under.search : from || "/", {replace: true});
    }, [navigate]);

    const expandPlayer = useCallback(() => {
        const {urlId, playing, location} = now.current;
        if (urlId || !playing) return;
        navigate(playerPath(playing.id, {
            version: playing.version,
            start: playing.start === null ? undefined : Number(playing.start),
            from: location.pathname + location.search,
        }), {state: EXPAND});
    }, [navigate]);

    const openTitle = useCallback((id: string, {version = null, start}: { version?: string | null; start?: number } = {}) => {
        const {urlId, playing, location} = now.current;
        const next: PlayTarget = {id, version, start: start === undefined ? null : String(start)};
        if (urlId) {
            keptRef.current = next;
            setKept(next);
            const from = new URLSearchParams(location.search).get("from");
            navigate(playerPath(id, {version, start, from}), {replace: true});
        } else if (playing) {
            setKept(next);
        } else {
            navigate(playerPath(id, {version, start, from: location.pathname + location.search}));
        }
    }, [navigate]);

    const closePlayer = useCallback(() => {
        setKept(null);
        minimizePlayer();
    }, [minimizePlayer]);

    return useMemo(
        () => ({playing, isMini: !!playing && !urlId, page, restarts, openTitle, minimizePlayer, expandPlayer, closePlayer}),
        [playing, urlId, page, restarts, openTitle, minimizePlayer, expandPlayer, closePlayer],
    );
}
