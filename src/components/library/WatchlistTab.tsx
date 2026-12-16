import {Button, Spinner, Switch, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useNavigate, useSearchParams} from "react-router-dom";
import {useWatchlist} from "../../hooks/useWatchlist.ts";
import {usePreferences, useSavePreference} from "../../lib/preferences.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import WatchlistCard from "../media/WatchlistCard.tsx";

const FILTERS = [["all", "All"], ["ready", "Ready to watch"], ["missing", "Not in Plex"]] as const;

/** The signed-in user's watchlist, in Plex or not: all of it, or the movies or shows of it. */
export default function WatchlistTab({mediaType}: { mediaType?: "movie" | "tv" }) {
    const navigate = useNavigate();
    const {isGuest, can} = useAuth();
    const {data, isLoading, isError, refetch} = useWatchlist();
    const {watchlist} = usePreferences();
    const save = useSavePreference("watchlist");
    const [params, setParams] = useSearchParams();
    const show = FILTERS.find(([id]) => id === params.get("show"))?.[0] ?? "all";
    const saved = (data ?? []).filter(e => !mediaType || e.mediaType === mediaType);
    const list = saved.filter(e => show === "all" || (show === "ready") === !!e.plex);
    const noun = mediaType === "movie" ? "movie" : mediaType === "tv" ? "show" : "movie or show";

    const setShow = (next: string) => {
        const p = new URLSearchParams(params);
        if (next === "all") p.delete("show");
        else p.set("show", next);
        setParams(p, {replace: true});
    };

    if (isGuest) return <p className="text-center text-default-500 py-20">Sign in with your own Plex account to keep a watchlist.</p>;
    if (isLoading) return <div className="flex justify-center py-20"><Spinner/></div>;
    if (isError) {
        return (
            <div className="flex flex-col items-center py-20 gap-3">
                <p className="text-default-500">Your watchlist didn't load.</p>
                <Button size="sm" radius="full" variant="flat" onPress={() => void refetch()}>Try again</Button>
            </div>
        );
    }
    return (
        <div className="mt-6">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-4 mb-6 empty:hidden">
                {saved.length > 0 && (
                    <Tabs aria-label="Show" radius="full" size="sm" color="primary" selectedKey={show}
                          onSelectionChange={k => k !== show && setShow(String(k))}
                          classNames={{tabList: "bg-content2/80 ring-1 ring-white/5 p-1", tab: "px-4 h-8", tabContent: "font-semibold text-default-600"}}>
                        {FILTERS.map(([id, title]) => <Tab key={id} title={title}/>)}
                    </Tabs>
                )}
                {can("arr.request") && (
                    <Switch size="sm" color="primary" className="sm:ml-auto flex-row-reverse gap-3 max-w-none"
                            isSelected={watchlist.autoRequest} onValueChange={autoRequest => save.mutate({autoRequest})}>
                        <span className="block text-sm font-medium">Request missing titles</span>
                        <span className="block text-xs text-default-500">{can("requests.auto") ? "Adds them to Radarr or Sonarr when you save them" : "Sends a request when you save them"}</span>
                    </Switch>
                )}
            </div>
            {!saved.length ? (
                <div className="flex flex-col items-center text-center py-20 gap-3">
                    <div className="w-16 h-16 rounded-2xl bg-content2 flex items-center justify-center">
                        <Icon icon="mdi:bookmark-outline" width="32" className="text-default-400"/>
                    </div>
                    <p className="font-semibold">Nothing saved yet</p>
                    <p className="text-sm text-default-500 max-w-sm">Use the bookmark on a {noun} to keep it here, even when Plex doesn't have it yet.</p>
                    <Button className="mt-2 font-semibold" radius="full" color="primary" variant="flat" onPress={() => navigate("/search")}>Find something to watch</Button>
                </div>
            ) : list.length ? (
                <div><div className="grid-posters">{list.map(e => <WatchlistCard key={e.id} entry={e}/>)}</div></div>
            ) : (
                <p className="text-center text-default-500 py-16">{show === "ready" ? "Nothing on your watchlist is in Plex yet." : "Everything on your watchlist is in Plex."}</p>
            )}
        </div>
    );
}
