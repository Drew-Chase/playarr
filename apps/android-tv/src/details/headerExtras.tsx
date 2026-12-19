// Round header buttons a Plex title's page adds to the usual ones, as the
// web's details page has them:
// - Your rating (the web's StarRating): opens radio cards of ½ to 5 stars,
//   or Clear, saved to Plex. Not for the shared guest account.
// - Version (the web's VersionPicker): for a title with several files,
//   radio cards of each with its resolution, codec, container and size; Play
//   and Restart then start that one.
// - Theme music (the web's ThemeMusicControl): the song plays by itself on
//   the page; the button stops it, plays it again, or turns the setting back
//   on (the setting lives in This TV › Playback).
// Each hook returns its button (or nothing) and the panel to draw with it.
import {type ReactNode, useState} from "react";
import {useIsFocused} from "expo-router";
import type {PlexMediaItem} from "@playarr/core";
import {STAR_STEPS, starsText, useRating, useThemeMusic, useVersionChoice} from "@playarr/app-native";
import {ChoicePanel, type ChoiceOption} from "../server/kit";
import type {HeaderAction, HeaderBadge} from "../ui";

const ratingOptions: ChoiceOption<number>[] = [
    ...STAR_STEPS.map(s => ({value: s, label: starsText(s)})),
    {value: 0, label: "No rating", detail: "Clear your rating"},
];

/** The rating button and its panel; no button for the guest account. */
export function useRatingAction(item: PlexMediaItem | undefined): { action?: HeaderAction; badge?: HeaderBadge; panel: ReactNode } {
    const {stars, canRate, isPending, rate} = useRating(item);
    const [open, setOpen] = useState(false);
    if (!canRate) return {panel: null};
    return {
        action: {
            key: "rating", icon: stars ? "mdi:star" : "mdi:star-outline", active: !!stars, isLoading: isPending,
            label: stars ? `Your rating: ${starsText(stars)}` : "Rate it", onPress: () => setOpen(true),
        },
        badge: stars ? {label: `Your rating ${starsText(stars)}`, icon: "mdi:star", color: "warning"} : undefined,
        panel: open ? (
            <ChoicePanel isOpen title="Your rating" note="Your own rating, kept in Plex." options={ratingOptions} value={stars}
                         onPick={rate} onClose={() => setOpen(false)}/>
        ) : null,
    };
}

/**
 * The version Play starts, and its button and panel when `item` has several
 * (a show or season plays an episode, so it has none).
 */
export function useVersionAction(item: PlexMediaItem | undefined) {
    const choice = useVersionChoice(item?.type === "movie" || item?.type === "episode" ? item : undefined);
    const [open, setOpen] = useState(false);
    const current = choice.options.find(o => o.id === Number(choice.chosen?.id));
    const action: HeaderAction | undefined = choice.options.length > 1 ? {
        key: "version", icon: "mdi:filmstrip-box-multiple", label: `Version: ${current?.name ?? "Version"}`, onPress: () => setOpen(true),
    } : undefined;
    const panel = open ? (
        <ChoicePanel isOpen title="Version to play" note="Play and Restart start this one. You can change it while watching too."
                     options={choice.options.map(o => ({value: o.id, label: o.name, detail: o.detail}))}
                     value={current?.id ?? choice.options[0]?.id} onPick={choice.choose} onClose={() => setOpen(false)}/>
    ) : null;
    return {action, panel, chosen: choice.chosen, version: choice.version};
}

/** The theme music button, while the item (or its show) has a theme song. The song plays while the page is on screen. */
export function useThemeMusicAction(item: PlexMediaItem | undefined): HeaderAction | undefined {
    const onScreen = useIsFocused();
    const music = useThemeMusic(item, onScreen);
    if (!music.available) return undefined;
    return {
        key: "theme", icon: !music.enabled ? "mdi:music-note-off-outline" : music.playing ? "mdi:music-note" : "mdi:music-note-outline",
        active: music.playing,
        label: !music.enabled ? "Theme music is off: turn it on" : music.playing ? "Stop the theme music" : "Play the theme music",
        onPress: music.toggle,
    };
}
