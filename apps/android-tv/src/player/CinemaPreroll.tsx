// Cinema trailers before a movie, the web's CinemaPreroll
// (apps/web/src/components/player/CinemaPreroll.tsx) for the remote: Plex's
// trailers and the server's pre-roll video play one after another, then the
// movie starts. One that won't play (as it is, then converted) is skipped.
// Which ones, and whether at all, comes from useCinema in @playarr/app-native.
//
// Skip to movie has focus, so one OK starts the movie; Next trailer sits
// beside it while more follow. Play/Pause pauses, Fast-forward moves to the
// next one, Back leaves the player, as Escape does on the web.
import {useEffect, useRef, useState} from "react";
import {ActivityIndicator, Text, View} from "react-native";
import {useIsFocused} from "expo-router";
import {useVideoPlayer, VideoView} from "expo-video";
import {activateKeepAwakeAsync, deactivateKeepAwake} from "expo-keep-awake";
import {LinearGradient} from "expo-linear-gradient";
import type {CinemaItem} from "@playarr/core";
import {colors, tv} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {useBackHandler, useRemote} from "../tv";
import {ClipBar, playedToEnd, useClip, useIsPlaying, usePlayPauseKey} from "../trailer";

const AWAKE_TAG = "playarr-cinema";

export function CinemaPreroll({items, server, onDone, onExit}: {
    items: CinemaItem[];
    server: string;
    /** All played or skipped: start the movie. */
    onDone: () => void;
    /** Back: leave the player. */
    onExit: () => void;
}) {
    const isFocused = useIsFocused();
    const player = useVideoPlayer(null);
    const [index, setIndex] = useState(0);
    const current = items[index];
    const {status} = useClip(player, current ? {kind: "plex", ratingKey: current.ratingKey} : null, server);
    const playing = useIsPlaying(player);
    const playPause = usePlayPauseKey(player);

    const nextRef = useRef(() => undefined as void);
    nextRef.current = () => {
        if (index + 1 >= items.length) onDone();
        else setIndex(index + 1);
    };
    // The end of one, or one that won't play, moves on
    useEffect(() => {
        const sub = player.addListener("playToEnd", () => {
            if (playedToEnd(player)) nextRef.current();
        });
        return () => sub.remove();
    }, [player]);
    useEffect(() => {
        if (status === "failed") nextRef.current();
    }, [status]);

    useEffect(() => {
        if (!playing) return;
        void activateKeepAwakeAsync(AWAKE_TAG).catch(() => undefined);
        return () => void deactivateKeepAwake(AWAKE_TAG).catch(() => undefined);
    }, [playing]);

    useRemote({
        playPause,
        play: () => player.play(),
        pause: () => player.pause(),
        fastForward: () => nextRef.current(),
        next: () => nextRef.current(),
    }, isFocused, {underModals: false});
    useBackHandler(() => {
        onExit();
        return true;
    }, isFocused);

    if (!current) return null;
    const more = index + 1 < items.length;
    return (
        <View style={{flex: 1, backgroundColor: "black"}}>
            <VideoView player={player} style={{flex: 1}} nativeControls={false} contentFit="contain" fullscreenOptions={{enable: false}}/>

            <LinearGradient colors={["rgba(0,0,0,0.7)", "transparent"]} pointerEvents="none"
                            style={{position: "absolute", top: 0, left: 0, right: 0, height: 130}}/>
            <View className="absolute flex-row items-start gap-4" pointerEvents="none"
                  style={{top: tv.safe.vertical, left: tv.safe.horizontal, right: tv.safe.horizontal}}>
                <View className="flex-1 gap-1">
                    <Text className="text-primary font-semibold" style={textStyle("meta")}>
                        {current.kind === "trailer" ? "Coming attraction" : "Before the movie"}
                    </Text>
                    <Text className="text-white font-semibold" style={textStyle("h2")} numberOfLines={1}>
                        {current.title}{current.year ? <Text className="text-white/60 font-normal">  ({current.year})</Text> : null}
                    </Text>
                </View>
                {items.length > 1 ? (
                    <View className="rounded-full bg-black/60 px-3 py-1">
                        <Text className="text-white/80" style={[textStyle("meta"), {fontVariant: ["tabular-nums"]}]}>{index + 1} of {items.length}</Text>
                    </View>
                ) : null}
            </View>

            {status === "loading" ? (
                <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
                    <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
                </View>
            ) : !playing ? (
                <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
                    <View className="w-20 h-20 rounded-full bg-black/60 items-center justify-center">
                        <Icon icon="mdi:pause" size={44} color="white"/>
                    </View>
                </View>
            ) : null}

            <View className="absolute flex-row items-center gap-3" style={{right: tv.safe.horizontal, bottom: tv.safe.vertical + 8}}>
                {more ? <Button variant="flat" icon="mdi:skip-next" onPress={() => nextRef.current()}>Next trailer</Button> : null}
                {/* Drawn anew as Next trailer goes (the last one plays), which takes the focus it had */}
                <Button key={more ? "skip" : "skip-last"} color="primary" icon="mdi:skip-forward" hasTVPreferredFocus onPress={onDone}>Skip to movie</Button>
            </View>

            <ClipBar player={player} slim/>
        </View>
    );
}
