// The end-credits screen, as the web player shows it: once the credits start
// and something comes next, the video shrinks to a small picture at the top
// left and keeps playing there, over the title's art, with "You may also like"
// under it and the next title's card, with its countdown, on the right.
// Tapping the small video, or Back, cancels: the video grows back and the
// screen stays away for this title.
//
// The video is an expo-video SurfaceView, which doesn't follow transforms, so
// the player animates the box around it (left/top/right/bottom) instead of
// scaling it: useCreditsFrame. The art goes under the video (CreditsBackdrop)
// and the rest over it (CreditsScreen).
import {memo, useEffect, useRef, useState} from "react";
import {BackHandler, FlatList, Image, Pressable, Text, useWindowDimensions, View} from "react-native";
import Animated, {Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming} from "react-native-reanimated";
import {useRouter} from "expo-router";
import type {VideoPlayer} from "expo-video";
import {type PlexMediaItem, useRelated} from "@playarr/core";
import {UP_NEXT_S, useUpNext} from "@playarr/player-native";
import {colors} from "@playarr/theme";
import {Button, Icon, PosterCard} from "@playarr/ui-native";
import {art, formatDuration, posterOf} from "@playarr/app-native";

/** How long the video takes to shrink or grow back, as on the web. */
export const SHRINK_MS = 700;
/** The most related titles shown, as on the web. */
const RELATED = 12;
/** The narrowest and widest a related poster gets; its height follows. */
const POSTER_MIN = 40, POSTER_MAX = 160;

/** Where the small video sits, in the player's coordinates. */
export interface CreditsFrame {
    left: number;
    top: number;
    width: number;
    height: number;
}

/**
 * The small video's place in the player's screen, inside the side insets: a
 * 16:9 box, at most half the height, so the related titles fit under it.
 */
export function creditsFrame(screen: { width: number; height: number }, left: number): CreditsFrame {
    const w = Math.round(Math.min(screen.width * 0.4, (screen.height * 0.5 * 16) / 9));
    return {left, top: 16, width: w, height: Math.round((w * 9) / 16)};
}

/**
 * The style of the box around the video: the whole screen, or `frame` while
 * the credits screen shows, moving between them over SHRINK_MS. It moves the
 * box's edges, not a transform, so the video's surface really resizes.
 */
export function useCreditsFrame(on: boolean, frame: CreditsFrame, screen: { width: number; height: number }) {
    const p = useSharedValue(0);
    useEffect(() => {
        p.value = withTiming(on ? 1 : 0, {duration: SHRINK_MS, easing: Easing.inOut(Easing.ease)});
    }, [on, p]);
    const right = Math.max(0, screen.width - frame.left - frame.width);
    const bottom = Math.max(0, screen.height - frame.top - frame.height);
    return useAnimatedStyle(() => ({
        position: "absolute",
        left: p.value * frame.left,
        top: p.value * frame.top,
        right: p.value * right,
        bottom: p.value * bottom,
        borderRadius: p.value * 12,
        overflow: "hidden",
        // Around a picture that isn't 16:9, instead of the art behind it
        backgroundColor: "black",
    }));
}

/** The title's art filling the screen, darkened, under the small video. */
export function CreditsBackdrop({item}: { item: PlexMediaItem | undefined }) {
    const picture = art(item?.art || item?.thumb, 1280, 720);
    return (
        <Animated.View entering={FadeIn.duration(SHRINK_MS)} exiting={FadeOut.duration(SHRINK_MS)} pointerEvents="none"
                       style={{position: "absolute", top: 0, left: 0, right: 0, bottom: 0}}>
            {picture ? <Image source={picture} style={{width: "100%", height: "100%"}} resizeMode="cover"/> : <View className="flex-1 bg-content1"/>}
            <View className="absolute inset-0 bg-black/60"/>
        </Animated.View>
    );
}

/**
 * The bar under "Playing in N seconds", filling smoothly through each second,
 * and staying where it stopped while the count is held (`left` seconds to go).
 */
function CountdownBar({countdown, left}: { countdown: number | null; left: number | null }) {
    const fill = useSharedValue(0);
    useEffect(() => {
        if (countdown == null) {
            fill.value = left == null ? 0 : (UP_NEXT_S - left) / UP_NEXT_S;
            return;
        }
        fill.value = withTiming((UP_NEXT_S - countdown + 1) / UP_NEXT_S, {duration: 1000, easing: Easing.linear});
    }, [countdown, left, fill]);
    const style = useAnimatedStyle(() => ({width: `${fill.value * 100}%`}));
    return (
        <View className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
            <Animated.View style={[{height: "100%", borderRadius: 999, backgroundColor: colors.primary.DEFAULT}, style]}/>
        </View>
    );
}

const code = (n: number | undefined) => String(n ?? 0).padStart(2, "0");

/** The next title: its picture, name, length, summary, the countdown and Play now. */
function UpNext({next, countdown, left, autoplay, waitingForHost, held, onHold, onPlay}: {
    next: PlexMediaItem;
    countdown: number | null;
    /** Seconds left on the count, kept while it is held. */
    left: number | null;
    autoplay: boolean;
    waitingForHost: boolean;
    /** The countdown is held by its own button. */
    held: boolean;
    onHold: () => void;
    onPlay: () => void;
}) {
    const episode = next.type === "episode";
    const picture = art(episode ? next.thumb : next.art || next.thumb, 320, 180);
    const facts = [formatDuration(next.duration), next.contentRating].filter(Boolean).join(" · ");
    const status = waitingForHost ? "Waiting for host"
        : !autoplay ? "Autoplay is off"
            : held ? "Autoplay paused"
                // Counting, or about to (the first second, or held by a sheet over it)
                : `Playing in ${countdown ?? left ?? UP_NEXT_S} second${(countdown ?? left ?? UP_NEXT_S) !== 1 ? "s" : ""}`;
    return (
        <View>
            <Text className="text-white/70 text-xs font-semibold mb-1.5">Up next</Text>
            <View className="rounded-large bg-content1/90 border border-white/10 overflow-hidden p-3 gap-2.5">
                <View className="flex-row gap-3">
                    {/* A watch party member can't play it: the host moves the whole room on */}
                    <Pressable onPress={onPlay} disabled={waitingForHost} accessibilityRole={waitingForHost ? "image" : "button"}
                               accessibilityLabel={waitingForHost ? next.title : `Play ${next.title}`}
                               className="w-36 rounded-medium overflow-hidden bg-default-100" style={{aspectRatio: 16 / 9}}>
                        {picture ? <Image source={picture} style={{width: "100%", height: "100%"}} resizeMode="cover"/> : null}
                        {waitingForHost ? null : (
                            <View className="absolute inset-0 items-center justify-center bg-black/30">
                                <Icon icon="mdi:play-circle-outline" size={36} color="rgba(255,255,255,0.85)"/>
                            </View>
                        )}
                    </Pressable>
                    <View className="flex-1 justify-center">
                        {episode && next.grandparentTitle ? <Text className="text-white/50 text-xs" numberOfLines={1}>{next.grandparentTitle}</Text> : null}
                        <Text className="text-white text-sm font-semibold" numberOfLines={2}>
                            {episode ? `S${code(next.parentIndex)}E${code(next.index)} — ${next.title}` : next.title}
                        </Text>
                        {facts ? <Text className="text-white/50 text-xs mt-0.5" numberOfLines={1}>{facts}</Text> : null}
                    </View>
                </View>
                {next.summary ? <Text className="text-white/70 text-xs" numberOfLines={3}>{next.summary}</Text> : null}
                <View className="flex-row items-center gap-2">
                    {autoplay ? (
                        <Pressable onPress={onHold} hitSlop={10} accessibilityRole="button"
                                   accessibilityLabel={held ? "Resume countdown" : "Pause countdown"}>
                            <Icon icon={held ? "mdi:play" : "mdi:pause"} size={20} color={colors.primary.DEFAULT}/>
                        </Pressable>
                    ) : waitingForHost ? <Icon icon="mdi:account-clock" size={20} color={colors.default[400]}/> : null}
                    <Text className="text-white text-xs font-medium">{status}</Text>
                    {autoplay ? <CountdownBar countdown={countdown} left={left}/> : <View className="flex-1"/>}
                    {waitingForHost ? null : <Button size="sm" color="primary" icon="mdi:play" onPress={onPlay}>Play now</Button>}
                </View>
            </View>
        </View>
    );
}

/**
 * Everything over the small video. Always mounted while the player is, so it
 * notices when the credits start; it says so through
 * `onActive`, and the player shrinks the video and hides its own controls.
 */
export const CreditsScreen = memo(function CreditsScreen({player, item, credits, next, autoplay, waitingForHost, paused, hidden, frame, right, onActive, onPlay}: {
    player: VideoPlayer;
    /** What's playing: the related titles are its show's or its own. */
    item: PlexMediaItem | undefined;
    credits: number | null;
    next: PlexMediaItem | undefined;
    /** Whether the next title starts by itself (a watch party leaves it to the host). */
    autoplay: boolean;
    /** In a watch party and not its host: only the host moves on. */
    waitingForHost: boolean;
    /** Hold the count, as while a menu is open. */
    paused: boolean;
    /** Draw nothing (picture in picture shows the video alone). */
    hidden: boolean;
    frame: CreditsFrame;
    /** The inset from the right edge (the camera cutout's side). */
    right: number;
    onActive: (active: boolean) => void;
    onPlay: () => void;
}) {
    const router = useRouter();
    const [held, setHeld] = useState(false);
    const {active, countdown, left, dismiss} = useUpNext(player, {credits, next, autoplay, paused: paused || held, onPlay});
    useEffect(() => {
        onActive(active);
        if (!active) setHeld(false);
    }, [active, onActive]);
    useEffect(() => () => onActive(false), [onActive]);

    // Back cancels to the credits full screen before it leaves the player
    const dismissRef = useRef(dismiss);
    dismissRef.current = dismiss;
    // Not while a panel is open over it (paused): its own Back closes it first
    const backHere = active && !paused;
    useEffect(() => {
        if (!backHere) return;
        const sub = BackHandler.addEventListener("hardwareBackPress", () => {
            dismissRef.current();
            return true;
        });
        return () => sub.remove();
    }, [backHere]);

    const relatedId = active && item ? item.grandparentRatingKey || item.ratingKey : "";
    const {data: related} = useRelated(relatedId);
    if (hidden || !active || !next) return null;
    const items = (related ?? []).filter(r => r.ratingKey !== item?.ratingKey).slice(0, RELATED);

    const rowTop = frame.top + frame.height + 12;
    const columnLeft = frame.left + frame.width + 24;
    return (
        <Animated.View entering={FadeIn.duration(400).delay(300)} exiting={FadeOut.duration(250)} pointerEvents="box-none"
                       style={{position: "absolute", top: 0, left: 0, right: 0, bottom: 0}}>
            {/* The small video: tap to go back to full screen */}
            <Pressable onPress={dismiss} accessibilityRole="button" accessibilityLabel="Back to full screen"
                       className="rounded-xl border-2 border-white/20 active:border-white/60 items-end justify-start p-1.5"
                       style={{position: "absolute", left: frame.left, top: frame.top, width: frame.width, height: frame.height}}>
                <View className="rounded-full bg-black/50 p-1">
                    <Icon icon="mdi:arrow-expand-all" size={16} color="white"/>
                </View>
            </Pressable>

            {/* You may also like, under the small video */}
            {items.length ? (
                <View style={{position: "absolute", left: frame.left, top: rowTop, width: frame.width + 12, bottom: 4}}>
                    <Text className="text-white text-sm font-semibold mb-1.5">You may also like</Text>
                    <RelatedRow items={items} onOpen={id => router.replace({pathname: "/item/[id]", params: {id}})}/>
                </View>
            ) : null}

            {/* Up next, on the right */}
            <View style={{position: "absolute", left: columnLeft, right, bottom: 16}}>
                <UpNext next={next} countdown={countdown} left={left} autoplay={autoplay} waitingForHost={waitingForHost} held={held}
                        onHold={() => setHeld(h => !h)} onPlay={onPlay}/>
            </View>
        </Animated.View>
    );
});

/** The related titles' posters in a row that scrolls sideways. */
function RelatedRow({items, onOpen}: { items: PlexMediaItem[]; onOpen: (id: string) => void }) {
    const [height, setHeight] = useState(0);
    const {fontScale} = useWindowDimensions();
    // As tall as fits with its title line (20 at the usual text size), the gap above that and the card's edges
    const width = Math.min(POSTER_MAX, Math.max(POSTER_MIN, Math.floor(((height - 20 * fontScale - 12) * 2) / 3) + 6));
    return (
        <View className="flex-1" onLayout={e => setHeight(e.nativeEvent.layout.height)}>
            {height ? (
                <FlatList horizontal data={items} keyExtractor={it => it.ratingKey} showsHorizontalScrollIndicator={false}
                          contentContainerStyle={{gap: 8}}
                          renderItem={({item: it}) => (
                              <PosterCard width={width} title={it.title} image={posterOf(it)} onPress={() => onOpen(it.ratingKey)}/>
                          )}/>
            ) : null}
        </View>
    );
}
