// Round header buttons a Plex title's page adds to the usual ones, as the
// web's details page has them:
// - Your rating (the web's StarRating): opens a dialog with a row of five
//   stars; Left and Right take it down or up by half a star (outline, half,
//   full), OK saves it to Plex, and Clear rating removes it. Not for the
//   shared guest account.
// - Version (the web's VersionPicker): for a title with several files,
//   radio cards of each with its resolution, codec, container and size; Play
//   and Restart then start that one.
// - Theme music (the web's ThemeMusicControl): the song plays by itself on
//   the page; the button stops it, plays it again, or turns the setting back
//   on (the setting lives in This TV › Playback).
// Each hook returns its button (or nothing) and the panel to draw with it.
import {type ReactNode, useState} from "react";
import {Text, View} from "react-native";
import {useIsFocused} from "expo-router";
import type {PlexMediaItem} from "@playarr/core";
import {colors, tv} from "@playarr/theme";
import {Dialog, Focusable, Icon} from "@playarr/ui-native";
import {starsText, useRating, useThemeMusic, useVersionChoice} from "@playarr/app-native";
import {ChoicePanel} from "../server/kit";
import {FocusGuide, useRemote} from "../tv";
import type {HeaderAction, HeaderBadge} from "../ui";

const STARS = [1, 2, 3, 4, 5];
const STAR_SIZE = 64;

/** Star `n` of five at `value`: full, half (an outline half filled) or an outline, as the web draws it. */
function starIcon(value: number, n: number): string {
    if (value >= n) return "mdi:star";
    if (value >= n - 0.5) return "mdi:star-half-full";
    return "mdi:star-outline";
}

/**
 * Five stars in a row, focused on opening, starting at the current rating.
 * Left and Right move it by half a star between none and five; OK saves it
 * (none clears it). Clear rating and Cancel sit below.
 */
function RatingDialog({stars, onRate, onClose}: { stars: number; onRate: (value: number | null) => void; onClose: () => void }) {
    const [value, setValue] = useState(stars);
    const [onStars, setOnStars] = useState(true);
    useRemote({
        left: () => setValue(v => Math.max(0, v - 0.5)),
        right: () => setValue(v => Math.min(5, v + 0.5)),
    }, onStars);
    const done = (next: number | null) => {
        onClose();
        onRate(next);
    };
    return (
        <Dialog isOpen title="Your rating" message="Your own rating, kept in Plex." onClose={onClose}
                actions={[...(stars ? [{label: "Clear rating", icon: "mdi:star-off-outline", onPress: () => done(null)}] : []),
                    {label: "Cancel", onPress: onClose}]}>
            {/* Left and Right change the rating; they never move focus out of the row */}
            <FocusGuide trapFocusLeft trapFocusRight>
                <Focusable look="soft" fill={false} scale={1} rounded={16} hasTVPreferredFocus onPress={() => done(value || null)}
                           onFocus={() => setOnStars(true)} onBlur={() => setOnStars(false)}
                           accessibilityRole="adjustable" accessibilityLabel={`Your rating: ${starsText(value)}`}
                           accessibilityHint="Left and Right change it by half a star; OK saves it">
                    {({focused}) => (
                        <View className="items-center gap-3 py-5">
                            <View className="flex-row gap-4">
                                {STARS.map(n => <Icon key={n} icon={starIcon(value, n)} size={STAR_SIZE} color={colors.warning.DEFAULT}/>)}
                            </View>
                            <Text className="text-foreground font-semibold" style={{fontSize: tv.text.h2.size, lineHeight: tv.text.h2.lineHeight}}>
                                {starsText(value)}
                            </Text>
                            <Text className={focused ? "text-foreground" : "text-default-500"} style={{fontSize: tv.text.meta.size, lineHeight: tv.text.meta.lineHeight}}>
                                ◀ ▶ half a star  ·  OK saves
                            </Text>
                        </View>
                    )}
                </Focusable>
            </FocusGuide>
        </Dialog>
    );
}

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
            <RatingDialog stars={stars} onRate={rate} onClose={() => setOpen(false)}/>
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
