import {Icon} from "@iconify-icon/react";
import WatchlistTab from "../components/library/WatchlistTab.tsx";
import {useWatchlist} from "../hooks/useWatchlist.ts";

/**
 * Everything the signed-in user wants to watch. Home's row leads here; each
 * movie and show library has its part of the list as a tab.
 */
export default function Watchlist() {
    const {data} = useWatchlist();
    return (
        <div className="px-4 md:px-12 lg:px-16 pt-6 pb-12">
            <div className="flex items-center gap-3">
                <span className="w-11 h-11 rounded-xl bg-primary/15 text-primary flex items-center justify-center">
                    <Icon icon="mdi:bookmark" width="24"/>
                </span>
                <div>
                    <h1 className="text-2xl font-bold">Watchlist</h1>
                    {data && <p className="text-sm text-default-500">{data.length} {data.length === 1 ? "title" : "titles"}</p>}
                </div>
            </div>
            <WatchlistTab/>
        </div>
    );
}
