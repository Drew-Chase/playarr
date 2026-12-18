// One item menu for the whole TV app, as the phone's ItemMenuProvider: a
// card's long OK press, ⋮ More on a details page or in the player opens it
// with useItemMenu().item(…) (a Plex title) or .tmdb(…) (a title not in
// Plex). The remote's Menu key opens it for the card that has focus: cards
// report themselves with useMenuTarget() as they gain and lose focus, and the
// key (or Info, on remotes without one) is heard here, once for every screen.
import {createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState} from "react";
import {usePathname} from "expo-router";
import type {PlexMediaItem, WatchlistEntry} from "@playarr/core";
import type {ItemDialog} from "@playarr/app-native";
import {isModalOpen, toast} from "@playarr/ui-native";
import {useSession} from "@playarr/app-native";
import {useRemote} from "../tv";
import {ItemMenu, type ItemMenuOptions} from "./ItemMenu";
import {TmdbMenu, type TmdbTarget} from "./TmdbMenu";

/** What a focused card offers the Menu key. */
export type MenuTarget =
    | { kind: "plex"; item: PlexMediaItem; options?: ItemMenuOptions }
    | { kind: "tmdb"; target: TmdbTarget };

interface MenuApi {
    /** The menu of a Plex title. */
    item: (item: PlexMediaItem, options?: ItemMenuOptions) => void;
    /** One of a Plex title's dialogs, without the menu (Match on a Clean up row, Add subtitles in the player). */
    dialog: (item: PlexMediaItem, dialog: ItemDialog, options?: ItemMenuOptions) => void;
    /** The menu of a title not in Plex. */
    tmdb: (target: TmdbTarget, options?: { onPage?: boolean }) => void;
    /** A watchlist entry's: its Plex title's when Plex has it, else its TMDB title's. */
    entry: (entry: WatchlistEntry) => void;
    open: (target: MenuTarget) => void;
    /** A card took focus: the Menu key is for it now. */
    focus: (target: MenuTarget) => void;
    /** A card lost focus: the Menu key is for it no longer. */
    blur: (key: string) => void;
}

const noop = () => {};
const Context = createContext<MenuApi>({item: noop, dialog: noop, tmdb: noop, entry: noop, open: noop, focus: noop, blur: noop});

export const keyOfTarget = (t: MenuTarget) => t.kind === "plex" ? `plex:${t.item.ratingKey}` : `tmdb:${t.target.type}:${t.target.id}`;

/** The watchlist entry as a menu target, or null when it has neither a Plex item nor a TMDB id. */
export function entryTarget(e: WatchlistEntry): MenuTarget | null {
    if (e.plex) return {kind: "plex", item: e.plex};
    if (e.tmdbId) return {kind: "tmdb", target: {type: e.mediaType, id: e.tmdbId, title: e.title, poster: e.poster}};
    return null;
}

type Shown =
    | { kind: "plex"; item: PlexMediaItem; options: ItemMenuOptions; open: boolean; dialog?: ItemDialog }
    | { kind: "tmdb"; target: TmdbTarget; onPage?: boolean; open: boolean };

export function ItemMenuProvider({children}: { children: ReactNode }) {
    const {state} = useSession();
    const signedIn = state.status === "signed-in";
    const signedInRef = useRef(signedIn);
    signedInRef.current = signedIn;
    const [shown, setShownRaw] = useState<Shown | null>(null);
    // A new key each time it opens: opening the same title's menu again starts it afresh
    const [seq, setSeq] = useState(0);
    // Looking around with sample titles, there is no server to act on
    const setShown = useCallback((next: Shown) => {
        if (!signedInRef.current) {
            toast("Sign in to use the item menu");
            return;
        }
        setShownRaw(next);
        setSeq(n => n + 1);
    }, []);
    const pathname = usePathname();
    const path = useRef(pathname);
    path.current = pathname;
    // The focused card, and the screen it is on: a card left behind on a
    // screen under the player never answers the player's Menu key
    const focused = useRef<{ target: MenuTarget; key: string; path: string } | null>(null);

    const open = useCallback((t: MenuTarget) => {
        if (t.kind === "plex") setShown({kind: "plex", item: t.item, options: t.options ?? {}, open: true});
        else setShown({kind: "tmdb", target: t.target, open: true});
    }, [setShown]);
    const api = useMemo<MenuApi>(() => ({
        item: (item, options) => setShown({kind: "plex", item, options: options ?? {}, open: true}),
        dialog: (item, dialog, options) => setShown({kind: "plex", item, options: options ?? {}, open: false, dialog}),
        tmdb: (target, options) => setShown({kind: "tmdb", target, onPage: options?.onPage, open: true}),
        entry: e => {
            const t = entryTarget(e);
            if (t) open(t);
        },
        open,
        focus: target => {
            focused.current = {target, key: keyOfTarget(target), path: path.current};
        },
        blur: key => {
            if (focused.current?.key === key) focused.current = null;
        },
    }), [open, setShown]);

    const menuKey = () => {
        const f = focused.current;
        if (!f || f.path !== path.current || isModalOpen()) return;
        open(f.target);
    };
    // Info too: many remotes (Google TV's among them) have no Menu key, and
    // in a development build the Menu key opens Expo's developer menu instead
    useRemote({menu: menuKey, info: menuKey}, signedIn);

    const close = () => setShownRaw(s => s && {...s, open: false});
    return (
        <Context.Provider value={api}>
            {children}
            {/* Kept mounted after the menu closes, so a panel it opened stays up */}
            {signedIn && shown?.kind === "plex" ? (
                <ItemMenu key={`plex:${shown.item.ratingKey}:${shown.dialog ?? "menu"}:${seq}`} item={shown.item} initialDialog={shown.dialog} isOpen={shown.open} options={shown.options} onClose={close}/>
            ) : null}
            {signedIn && shown?.kind === "tmdb" ? (
                <TmdbMenu key={`tmdb:${shown.target.type}:${shown.target.id}:${seq}`} target={shown.target} isOpen={shown.open} onPage={shown.onPage} onClose={close}/>
            ) : null}
        </Context.Provider>
    );
}

export const useItemMenu = () => useContext(Context);

/**
 * For a card: the handlers that make the Menu key open this target's menu
 * while the card has focus, and a long OK press open it. Pass them as the
 * card's onFocus, onBlur and onLongPress; `onFocus` still runs as before.
 */
export function useMenuTarget(target: MenuTarget | null, onFocus?: () => void) {
    const menu = useItemMenu();
    const latest = useRef(target);
    latest.current = target;
    return {
        onFocus: () => {
            if (latest.current) menu.focus(latest.current);
            onFocus?.();
        },
        onBlur: () => {
            if (latest.current) menu.blur(keyOfTarget(latest.current));
        },
        onLongPress: () => {
            if (latest.current) menu.open(latest.current);
        },
    };
}

/** useMenuTarget for a card drawn in a render callback (a grid's renderItem), where hooks can't be called. */
export function WithMenu({target, onFocus, children}: {
    target: MenuTarget | null;
    onFocus?: () => void;
    children: (handlers: ReturnType<typeof useMenuTarget>) => ReactNode;
}) {
    return children(useMenuTarget(target, onFocus));
}

/** A Plex collection (or a hub's entry) as the item the menu acts on; the menu reads its full metadata. */
export const collectionItem = (c: { ratingKey: string; title: string; thumb?: string; librarySectionID?: number | string }) =>
    ({...c, type: "collection"}) as unknown as PlexMediaItem;
