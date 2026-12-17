// The watchlist as a grid of posters: what's in Plex opens its page, what
// isn't yet opens its TMDB page, where it can be requested. All of it on the
// Watchlist page, or one kind in a library's Watchlist tab, as on the web.
import type {ReactElement} from "react";
import {FlatList, RefreshControl, useWindowDimensions} from "react-native";
import {useRouter} from "expo-router";
import type {WatchlistEntry} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Icon, PosterCard} from "@playarr/ui-native";
import {art, tmdbArt} from "./media";
import {Empty} from "./Page";
import {useUser} from "./session";
import {useWatchlist} from "./watchlist";

/** Where an entry opens: its Plex page, or its TMDB page when Plex lacks it. */
export function useOpenEntry() {
    const router = useRouter();
    return (e: WatchlistEntry) => {
        const key = e.plex?.ratingKey ?? e.ratingKey;
        if (key) router.push({pathname: "/item/[id]", params: {id: key}});
        else if (e.tmdbId) router.push({pathname: "/tmdb/[type]/[id]", params: {type: e.mediaType, id: String(e.tmdbId)}});
    };
}

export const entryImage = (e: WatchlistEntry) => e.plex?.thumb ? art(e.plex.thumb) : tmdbArt(e.poster);
export const entrySubtitle = (e: WatchlistEntry) =>
    e.plex || e.ratingKey ? (e.year ? String(e.year) : undefined) : "Not in Plex yet";

export function WatchlistGrid({mediaType, header}: { mediaType?: "movie" | "tv"; header?: ReactElement }) {
    const user = useUser();
    const open = useOpenEntry();
    const {width} = useWindowDimensions();
    const {data, isLoading, isRefetching, refetch, error} = useWatchlist();
    const columns = Math.max(3, Math.floor((width - 16) / 150));
    const cardWidth = Math.floor((width - 16 - (columns - 1) * 8) / columns);
    const entries = (data ?? []).filter(e => !mediaType || e.mediaType === mediaType);
    const kind = mediaType === "movie" ? "movie" : mediaType === "tv" ? "show" : "movie or show";

    if (user.isGuest) {
        return (
            <>
                {header}
                <Empty icon={<Icon icon="mdi:bookmark-off-outline" size={40} color={colors.default[400]}/>}
                       title="Guests don't have a watchlist" text="Sign in with your own Plex account to keep one."/>
            </>
        );
    }
    if (error) return <>{header}<Empty title="Can't load your watchlist" text={(error as Error).message}/></>;
    return (
        <FlatList
            data={entries}
            key={columns}
            numColumns={columns}
            keyExtractor={e => String(e.id)}
            columnWrapperClassName="gap-2"
            contentContainerClassName="gap-3 px-2 pb-10"
            ListHeaderComponent={header}
            refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()}
                                            tintColor={colors.primary.DEFAULT} colors={[colors.primary.DEFAULT]}
                                            progressBackgroundColor={colors.content1}/>}
            ListEmptyComponent={isLoading ? undefined : (
                <Empty icon={<Icon icon="mdi:bookmark-plus-outline" size={40} color={colors.default[400]}/>}
                       title="Nothing saved yet" text={`Tap the bookmark on a ${kind} to save it for later.`}/>
            )}
            renderItem={({item: e}) => (
                <PosterCard width={cardWidth} title={e.title} subtitle={entrySubtitle(e)} image={entryImage(e)} onPress={() => open(e)}/>
            )}
        />
    );
}
