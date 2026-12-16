import {Button, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useOnWatchlist, type WatchlistTitle} from "../../hooks/useWatchlist.ts";

const label = (listed: boolean) => listed ? "Remove from watchlist" : "Add to watchlist";

/** The watchlist button among a detail page's actions. */
export default function WatchlistButton({title}: { title: WatchlistTitle }) {
    const {available, listed, busy, toggle} = useOnWatchlist(title);
    if (!available) return null;
    return (
        <Tooltip content={label(listed)}>
            <Button variant="ghost" radius="sm" size="lg" isIconOnly className="border-2 border-white/90"
                    aria-label={label(listed)} aria-pressed={listed} isLoading={busy} onPress={toggle}>
                <Icon icon={listed ? "mdi:bookmark" : "mdi:bookmark-outline"} width="22" className={listed ? "text-primary" : undefined}/>
            </Button>
        </Tooltip>
    );
}

/** A bookmark in a poster's corner: always shown once saved, otherwise on hover, focus and touch screens. */
export function WatchlistCorner({title}: { title: WatchlistTitle }) {
    const {available, listed, busy, toggle} = useOnWatchlist(title);
    if (!available) return null;
    return (
        <button
            type="button"
            aria-label={`${label(listed)}: ${title.title}`}
            aria-pressed={listed}
            disabled={busy}
            onClick={e => {
                e.stopPropagation();
                toggle();
            }}
            className={`absolute top-1.5 left-1.5 z-10 w-8 h-8 rounded-full bg-black/60 backdrop-blur-md flex items-center justify-center transition-opacity hover:bg-black/80 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${listed ? "opacity-100" : "opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100"}`}
        >
            <Icon icon={listed ? "mdi:bookmark" : "mdi:bookmark-outline"} width="18" className={listed ? "text-primary" : "text-white"}/>
        </button>
    );
}
