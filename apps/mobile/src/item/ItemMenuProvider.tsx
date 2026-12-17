// One item menu for the whole app: a card's long press, or ⋮ on the details
// page, opens it with useItemMenu()(item).
import {createContext, type ReactNode, useCallback, useContext, useState} from "react";
import type {PlexMediaItem} from "@playarr/core";
import {ItemMenu} from "./ItemMenu";

type Open = (item: PlexMediaItem, options?: { inContinueWatching?: boolean }) => void;

const Context = createContext<Open>(() => {});

export function ItemMenuProvider({children}: { children: ReactNode }) {
    const [shown, setShown] = useState<{ item: PlexMediaItem; inContinueWatching?: boolean; open: boolean } | null>(null);
    const open = useCallback<Open>((item, options) => setShown({item, open: true, ...options}), []);
    return (
        <Context.Provider value={open}>
            {children}
            {/* Kept mounted after the menu closes, so a sheet it opened stays up */}
            {shown ? <ItemMenu key={shown.item.ratingKey} item={shown.item} isOpen={shown.open} inContinueWatching={shown.inContinueWatching}
                               onClose={() => setShown(s => s && {...s, open: false})}/> : null}
        </Context.Provider>
    );
}

export const useItemMenu = () => useContext(Context);
