// The hero for someone signed in: up to five titles from useHomeData (what
// you're in the middle of, then what's new), taking turns. A movie or an
// episode offers Resume (or Play) and Details; a show or season, which has no
// one thing to play, opens its episodes instead, as the web's hero does.
// Watchlist adds the show for an episode or a season. Guests have none.
import {useEffect, useState} from "react";
import {useIsFocused} from "expo-router";
import type {PlexMediaItem} from "@playarr/core";
import {useMetadata} from "@playarr/core";
import {art, formatDuration, metaParts, progressOf, useOnWatchlist, type WatchlistTitle} from "@playarr/app-native";
import {useTvNav} from "../ui";
import {Hero, type HeroAction, type HeroSlide, type ScrolledPast, useRotation} from "./Hero";

/** The show an episode or a season belongs to, or the item itself. */
function ownerOf(item: PlexMediaItem): { key: string; title: string } {
    if (item.type === "episode") return {key: item.grandparentRatingKey ?? item.ratingKey, title: item.grandparentTitle ?? item.title};
    if (item.type === "season") return {key: item.parentRatingKey ?? item.ratingKey, title: item.parentTitle ?? item.title};
    return {key: item.ratingKey, title: item.title};
}

const clearLogo = (item: PlexMediaItem | undefined) => item?.Image?.find(i => i.type === "clearLogo")?.url;

/**
 * Plex's clear logo for the title (the show's for an episode or a season).
 * Hub entries rarely carry their images, so the show's or the item's own
 * metadata is fetched (and cached) when they don't.
 */
function useLogo(item: PlexMediaItem) {
    const owner = ownerOf(item).key;
    const own = clearLogo(item);
    const {data} = useMetadata(own ? "" : owner);
    const path = own ?? clearLogo(data);
    return path ? art(path, 800, 400) : undefined;
}

function LiveHero({item, count, index, preferFocus, onFocusEnter, onFocusLeave}: {
    item: PlexMediaItem;
    count: number;
    index: number;
    preferFocus: boolean;
    onFocusEnter: () => void;
    onFocusLeave: () => void;
}) {
    const nav = useTvNav();
    const owner = ownerOf(item);
    const listTitle: WatchlistTitle = {ratingKey: owner.key, title: owner.title};
    const watchlist = useOnWatchlist(listTitle);
    const logo = useLogo(item);

    const playable = item.type === "movie" || item.type === "episode";
    const progress = progressOf(item);
    const left = progress && item.duration && item.viewOffset ? formatDuration(item.duration - item.viewOffset) : undefined;
    const primary: HeroAction = !playable
        ? {id: "primary", label: "Episodes", icon: "mdi:play-box-multiple-outline", onPress: () => nav.item(item)}
        : {id: "primary", label: progress ? "Resume" : "Play", icon: "mdi:play", onPress: () => nav.play(item)};
    const actions: HeroAction[] = [];
    if (playable) actions.push({id: "details", label: "Details", icon: "mdi:information-outline", onPress: () => nav.item(item)});
    if (watchlist.available) {
        actions.push({
            id: "watchlist", label: watchlist.onList ? "On Watchlist" : "Watchlist", icon: watchlist.onList ? "mdi:bookmark-check" : "mdi:bookmark-plus-outline",
            onPress: () => !watchlist.busy && watchlist.toggle(),
        });
    }

    const slide: HeroSlide = {
        key: item.ratingKey,
        title: owner.title,
        logo,
        line: item.type === "episode" ? `S${item.parentIndex ?? 0} · E${item.index ?? 0} — ${item.title}` : item.type === "season" ? item.title : undefined,
        chips: [
            ...item.type === "episode" ? metaParts(item).slice(1) : metaParts(item),
            ...item.rating ? [`★ ${item.rating.toFixed(1)}`] : [],
        ],
        summary: item.summary,
        progress,
        progressLabel: left ? `${left} left` : undefined,
        image: art(item.art || item.thumb, 1280, 720),
        primary,
        actions,
    };
    return <Hero slide={slide} count={count} index={index} preferFocus={preferFocus} onFocusEnter={onFocusEnter} onFocusLeave={onFocusLeave}/>;
}

/**
 * The featured titles taking turns. Which one shows, and whether focus is on
 * the hero, live here rather than in Home, so a turn re-renders the hero and
 * not every row under it. It waits while focus is on its buttons, while Home
 * is scrolled past it, and while another screen is in front.
 */
export function LiveHeroCarousel({featured, preferFocus, scrolled, onFocusEnter}: {
    featured: PlexMediaItem[];
    preferFocus: boolean;
    scrolled: ScrolledPast;
    /** Focus came into the buttons: Home scrolls back to the top. */
    onFocusEnter: () => void;
}) {
    const screenFocused = useIsFocused();
    const [focused, setFocused] = useState(false);
    const [past, setPast] = useState(false);
    useEffect(() => scrolled.subscribe(setPast), [scrolled]);
    const index = useRotation(featured.length, focused || past || !screenFocused);
    const item = featured[index];
    if (!item) return null;
    return (
        <LiveHero item={item} count={featured.length} index={index} preferFocus={preferFocus}
                  onFocusEnter={() => {
                      setFocused(true);
                      onFocusEnter();
                  }}
                  onFocusLeave={() => setFocused(false)}/>
    );
}
