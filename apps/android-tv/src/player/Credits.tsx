// The end-credits screen, as on the web's CreditsOverlay: once the credits
// start and there is something next, the playing video shrinks (700 ms) to a
// small 16:9 picture at the top left and keeps playing there, over the
// title's art darkened; "You may also like" (related titles, paging along
// every 5 s) runs along the bottom left and the Up next card, with its
// countdown, sits at the bottom right.
//
// The remote: Play now takes focus as it appears, so OK plays next. Left (or
// Down) reaches the related row, and moving into it pauses the countdown
// ("Autoplay paused", the pause button beside Play now resumes it); OK on a
// poster leaves the player for that title's page. The small video is
// focusable too: OK on it, like Back, cancels: the video grows back to full
// screen and the screen stays away for this title. Seeking back before the
// credits does the same until they start again.
//
// The player screen owns the video, so the parts live apart: useCreditsFrame
// animates the view around the VideoView (its layout, not a transform: on
// Android the video draws into a SurfaceView, which doesn't follow
// transforms), CreditsBackdrop draws the art under the video, and Credits
// the rest over it. Credits follows the clock itself (useUpNext), so only it
// draws again as time goes by.
import {type ComponentRef, memo, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Animated, Easing, Image, type LayoutChangeEvent, ScrollView, type ScrollViewInstance, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import type {VideoPlayer} from "expo-video";
import {type PlexMediaItem, useRelated} from "@playarr/core";
import {UP_NEXT_S, useUpNext} from "@playarr/player-native";
import {colors, radius, tv} from "@playarr/theme";
import {Button, Focusable, type FocusableHandle, Icon, PosterCard} from "@playarr/ui-native";
import {art, formatDuration} from "@playarr/app-native";
import {textStyle} from "../Page";
import {FocusGuide, FocusRow, useBackHandler} from "../tv";
import {tvItemHref} from "../ui";

/** How long the video takes to shrink or grow back, as on the web. */
const MOVE_MS = 700;
/** The small video's share of the screen's width, as on the web. */
const SMALL_SHARE = 0.3;
/** How often the related row pages along while focus is elsewhere. */
const PAGE_MS = 5_000;
/** At most this many related titles, as on the web. */
const RELATED_MAX = 12;
/**
 * The related posters, smaller than a browse row's (tv.card.poster): under
 * the small video there is room for one row of about 250 dp.
 */
const POSTER_W = Math.round(tv.card.poster * 0.75);
/** The Up next card's width. */
const CARD_W = 420;

export interface FrameRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

/**
 * Where the small video sits, and the animated layout of the view around
 * the VideoView: the whole screen, easing to the small frame while `small`;
 * `backdrop` is whether the art under it shows (until it is full screen again).
 */
export function useCreditsFrame(small: boolean) {
    const {width, height} = useWindowDimensions();
    const progress = useRef(new Animated.Value(small ? 1 : 0)).current;
    // The backdrop stays while the video grows back, and goes once it is full screen
    const [backdrop, setBackdrop] = useState(small);
    useEffect(() => {
        if (small) setBackdrop(true);
        // Layout can't run on the native driver; only this one view lays out again per frame
        const anim = Animated.timing(progress, {toValue: small ? 1 : 0, duration: MOVE_MS, easing: Easing.inOut(Easing.ease), useNativeDriver: false});
        anim.start(({finished}) => {
            if (finished && !small) setBackdrop(false);
        });
        return () => anim.stop();
    }, [small, progress]);
    const frame = useMemo(() => {
        const w = Math.round(width * SMALL_SHARE);
        const rect: FrameRect = {left: tv.safe.horizontal, top: tv.safe.vertical, width: w, height: Math.round(w * 9 / 16)};
        const lerp = (from: number, to: number) => progress.interpolate({inputRange: [0, 1], outputRange: [from, to]});
        const style = {
            position: "absolute" as const,
            left: lerp(0, rect.left),
            top: lerp(0, rect.top),
            width: lerp(width, rect.width),
            height: lerp(height, rect.height),
            borderRadius: lerp(0, radius.large),
            overflow: "hidden" as const,
            // Around a picture that isn't 16:9, instead of the art behind it
            backgroundColor: "black",
        };
        return {progress, rect, style};
    }, [width, height, progress]);
    return {...frame, backdrop};
}

/**
 * The title's art, darkened, filling the screen under the small video, with
 * a soft shadow behind it. Drawn before the VideoView, as anything drawn
 * over a SurfaceView hides it. Fades in as the video shrinks.
 */
export function CreditsBackdrop({item, progress, rect}: { item: PlexMediaItem | undefined; progress: Animated.Value; rect: FrameRect }) {
    // An episode's art is its show's
    const source = art(item?.art || item?.thumb, 1280, 720);
    const shadow = progress.interpolate({inputRange: [0.7, 1], outputRange: [0, 1], extrapolate: "clamp"});
    return (
        <Animated.View pointerEvents="none" className="absolute inset-0" style={{opacity: progress}}>
            {source ? <Image source={source} style={{width: "100%", height: "100%"}} resizeMode="cover"/> : <View className="flex-1 bg-content1"/>}
            <View className="absolute inset-0 bg-black/60"/>
            <Animated.View className="absolute bg-black/50" style={{
                left: rect.left - 6, top: rect.top - 2, width: rect.width + 12, height: rect.height + 14,
                borderRadius: radius.large + 6, opacity: shadow,
            }}/>
        </Animated.View>
    );
}

const pad2 = (n: number | undefined) => String(n ?? 0).padStart(2, "0");

/**
 * Everything over the video once the credits roll: the focusable small
 * video, the related row and the Up next card. Tells the screen when it
 * shows, so the screen shrinks the video, hides its controls and leaves the
 * arrows and OK to it.
 */
export const Credits = memo(function Credits({player, item, credits, next, autoplay, waitingForHost, paused, takeFocus, rect, onPlay, onShown}: {
    player: VideoPlayer;
    /** What plays now, for the related titles. */
    item: PlexMediaItem | undefined;
    credits: number | null;
    next: PlexMediaItem | undefined;
    /** Plays next by itself when the countdown ends (off in the settings, or a watch party member's). */
    autoplay: boolean;
    /** A watch party member: the host moves the room on. */
    waitingForHost: boolean;
    /** Hold the count, as while a panel is open or the viewer seeks. */
    paused: boolean;
    /** Take focus as it appears: not while a panel or the item menu has it. */
    takeFocus: boolean;
    /** Where the small video sits. */
    rect: FrameRect;
    onPlay: () => void;
    onShown: (shown: boolean) => void;
}) {
    const router = useRouter();
    // Paused by the viewer (the pause button, or moving into the related row)
    const [held, setHeld] = useState(false);
    const {active, countdown, left: secondsLeft, dismiss} = useUpNext(player, {credits, next, autoplay, paused: paused || held, onPlay});
    const shown = active && !!next;
    useEffect(() => {
        if (!shown) setHeld(false);
    }, [shown]);
    useEffect(() => {
        onShown(shown);
        return () => onShown(false);
    }, [shown, onShown]);
    // Subscribed as it shows, so it runs before the screen's own Back; not while a panel or
    // the item menu is open over it (paused), whose own Back closes them first
    useBackHandler(() => {
        dismiss();
        return true;
    }, shown && !paused);

    const relatedId = shown && item ? item.grandparentRatingKey || item.ratingKey : "";
    const {data: related} = useRelated(relatedId);
    const titles = useMemo(() => (related ?? []).slice(0, RELATED_MAX), [related]);
    // The first related poster, for the strip under the card to send focus to
    const [firstPoster, setFirstPoster] = useState<FocusableHandle | null>(null);
    // Play now, for the strip right of the small video to send focus to
    const [playNow, setPlayNow] = useState<ComponentRef<typeof View> | null>(null);
    const openTitle = useCallback((t: PlexMediaItem) => router.replace(tvItemHref({ratingKey: t.ratingKey, type: t.type, title: t.title})), [router]);
    const enterRow = useCallback(() => setHeld(true), []);

    if (!shown || !next) return null;
    const counting = autoplay && !paused && !held;
    const left = countdown ?? UP_NEXT_S;
    // The bar stays where the count stopped while it is held
    const filled = secondsLeft == null ? 0 : (UP_NEXT_S - secondsLeft) / UP_NEXT_S;
    const episode = next.type === "episode";
    const picture = art(episode ? next.thumb : next.art || next.thumb, 400, 225);
    const meta = [formatDuration(next.duration), next.contentRating].filter(Boolean).join(" · ");
    const status = waitingForHost ? "Waiting for host"
        : !autoplay ? "Autoplay is off"
            : counting ? `Playing in ${left} second${left === 1 ? "" : "s"}` : "Autoplay paused";

    return (
        <View className="absolute inset-0" pointerEvents="box-none">
            {/* Over the small video: OK (or a tap) grows it back */}
            {/* A watch party member has no Play now (the host moves the room on), so the small video takes focus */}
            <Focusable rounded={radius.large} scale={1.03} onPress={dismiss} hasTVPreferredFocus={waitingForHost && takeFocus} accessibilityRole="button" accessibilityLabel="Back to full screen"
                       style={{position: "absolute", left: rect.left - 3, top: rect.top - 3, width: rect.width + 6, height: rect.height + 6}}>
                {({focused}) => focused ? (
                    <View className="flex-1 items-center justify-center bg-black/30 rounded-large">
                        <Icon icon="mdi:arrow-expand-all" size={32} color="white"/>
                    </View>
                ) : <View className="flex-1"/>}
            </Focusable>
            {/* Right of the small video: Right from it (or from the row, through Up) reaches the card */}
            {playNow ? (
                <FocusGuide destinations={[playNow]} style={{
                    position: "absolute", top: rect.top, height: rect.height, left: rect.left + rect.width + 16, right: tv.safe.horizontal,
                }}/>
            ) : null}

            <Related titles={titles} firstRef={setFirstPoster} onEnter={enterRow} onOpen={openTitle} top={rect.top + rect.height + 8}/>

            <View className="absolute" style={{right: tv.safe.horizontal, bottom: tv.safe.vertical, width: CARD_W}}>
                <Text className="text-default-600 font-semibold mb-2" style={textStyle("meta")}>Up next</Text>
                <View className="rounded-large bg-content1/95 border border-divider overflow-hidden">
                    <View className="flex-row gap-4 p-4 pb-3">
                        <View className="rounded-medium overflow-hidden bg-default-100" style={{width: 168, aspectRatio: 16 / 9}}>
                            {picture ? <Image source={picture} style={{width: "100%", height: "100%"}} resizeMode="cover"/> : null}
                            <View className="absolute inset-0 items-center justify-center bg-black/30">
                                <Icon icon="mdi:play-circle-outline" size={40} color="white"/>
                            </View>
                        </View>
                        <View className="flex-1 justify-center gap-0.5">
                            {episode && next.grandparentTitle ? (
                                <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{next.grandparentTitle}</Text>
                            ) : null}
                            <Text className="text-white font-semibold" style={textStyle("body")} numberOfLines={2}>
                                {episode ? `S${pad2(next.parentIndex)}E${pad2(next.index)} — ${next.title}` : next.title}
                            </Text>
                            {meta ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{meta}</Text> : null}
                        </View>
                    </View>
                    {next.summary ? (
                        <Text className="text-default-600 px-4" style={textStyle("meta")} numberOfLines={3}>{next.summary}</Text>
                    ) : null}
                    <View className="flex-row items-center gap-3 px-4 pt-3 pb-4">
                        {/* Not for a watch party member: one OK would move this TV on alone */}
                        {waitingForHost ? null : (
                            <View collapsable={false} ref={setPlayNow}>
                                <Button color="primary" icon="mdi:play" hasTVPreferredFocus={takeFocus} onPress={onPlay}>Play now</Button>
                            </View>
                        )}
                        {autoplay ? (
                            <Button variant="flat" pill icon={counting ? "mdi:pause" : "mdi:play"}
                                    accessibilityLabel={counting ? "Pause the countdown" : "Resume the countdown"}
                                    onPress={() => setHeld(h => !h)}/>
                        ) : (
                            <Icon icon={waitingForHost ? "mdi:account-clock" : "mdi:timer-off-outline"} size={22} color={colors.default[500]}/>
                        )}
                        <Text className="flex-1 text-white font-medium" style={textStyle("meta")} numberOfLines={1}>{status}</Text>
                    </View>
                    {autoplay ? (
                        <View className="h-1 bg-white/10">
                            <View className="h-full" style={{
                                width: `${filled * 100}%`,
                                backgroundColor: colors.primary.DEFAULT,
                            }}/>
                        </View>
                    ) : null}
                </View>
                {/* Down from the card goes to the related row (nothing lies below it) */}
                {firstPoster ? <DownToRow to={firstPoster}/> : null}
            </View>
        </View>
    );
});

/** An invisible strip under the card: Down lands in it, and it passes focus on to the row's first poster. */
function DownToRow({to}: { to: FocusableHandle }) {
    return <FocusGuide style={{position: "absolute", left: 0, right: 0, bottom: -tv.safe.vertical, height: tv.safe.vertical - 4}} destinations={[to]}/>;
}

/**
 * "You may also like": up to 12 posters along the bottom left, under the
 * small video and left of the card. Pages along every 5 s while focus is
 * elsewhere; inside it, the focused poster is kept in view.
 */
const Related = memo(function Related({titles, firstRef, top, onEnter, onOpen}: {
    titles: PlexMediaItem[];
    firstRef: (h: FocusableHandle | null) => void;
    /** Below the small video. */
    top: number;
    /** Focus came into the row. */
    onEnter: () => void;
    onOpen: (item: PlexMediaItem) => void;
}) {
    const scroll = useRef<ScrollViewInstance>(null);
    const content = useRef<ComponentRef<typeof View>>(null);
    const x = useRef(0);
    const [width, setWidth] = useState(0);
    const [inRow, setInRow] = useState(false);
    const step = POSTER_W + tv.gap.card;
    const perPage = Math.max(1, Math.floor((width + tv.gap.card) / step));
    const pages = Math.max(1, Math.ceil(titles.length / perPage));
    const [page, setPage] = useState(0);
    useEffect(() => {
        if (inRow || pages <= 1) return;
        const timer = setInterval(() => setPage(p => (p + 1) % pages), PAGE_MS);
        return () => clearInterval(timer);
    }, [inRow, pages]);
    useEffect(() => {
        // Past the first page, a little further, so the room kept for the focus ring shows no sliver of the poster before
        if (!inRow) scroll.current?.scrollTo({x: page ? page * perPage * step + tv.rowPadding - tv.gap.card : 0, animated: true});
    }, [page, perPage, step, inRow]);

    if (!titles.length) return null;
    return (
        <View className="absolute" style={{left: tv.safe.horizontal - tv.rowPadding, right: tv.safe.horizontal + CARD_W + 24, top, bottom: tv.safe.vertical - 8}}>
            <Text className="text-white font-semibold" style={[textStyle("h2"), {paddingLeft: tv.rowPadding}]}>You may also like</Text>
            <FocusRow style={{flex: 1}} onFocusEnter={() => {
                setInRow(true);
                onEnter();
            }} onFocusLeave={() => setInRow(false)}>
                <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} scrollEventThrottle={16}
                            onScroll={e => (x.current = e.nativeEvent.contentOffset.x)}
                            onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width - 2 * tv.rowPadding)}
                            contentContainerStyle={{paddingHorizontal: tv.rowPadding, alignItems: "center"}}>
                    <View ref={content} style={{flexDirection: "row", gap: tv.gap.card}} onFocusCapture={e => {
                        // Keep the focused poster a gap clear of the row's edges (room for its ring),
                        // which leaves no sliver of the poster beyond it showing
                        const target = e.target as unknown as { measureLayout?: (rel: unknown, ok: (l: number, y: number, w: number) => void, fail: () => void) => void };
                        if (!target?.measureLayout || !content.current) return;
                        target.measureLayout(content.current, (l, _y, w) => {
                            const visible = width + 2 * tv.rowPadding;
                            // Where the poster sits in the scroller, past its padding
                            const left = tv.rowPadding + l;
                            let to: number | null = null;
                            if (left - tv.gap.card < x.current) to = l ? left - tv.gap.card : 0;
                            else if (left + w + tv.gap.card > x.current + visible) to = left + w + tv.gap.card - visible;
                            if (to !== null) scroll.current?.scrollTo({x: to, animated: true});
                        }, () => {});
                    }}>
                        {titles.map((t, i) => (
                            <PosterCard key={t.ratingKey} ref={i === 0 ? firstRef : undefined} width={POSTER_W}
                                        title={t.title} subtitle={t.year ? String(t.year) : undefined}
                                        image={art(t.thumb)} onPress={() => onOpen(t)}/>
                        ))}
                    </View>
                </ScrollView>
            </FocusRow>
        </View>
    );
});
