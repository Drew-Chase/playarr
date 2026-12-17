// The player: full screen in landscape with Android's own controls. It plays
// the file as it is when the phone can, and Plex's transcode (HLS) when it
// can't. It resumes where you left off, tells Plex how far you got, offers
// Skip intro, and goes on to the next episode.
import {useCallback, useEffect, useRef, useState} from "react";
import {ActivityIndicator, Text, View} from "react-native";
import {useLocalSearchParams, useRouter} from "expo-router";
import {useEvent} from "expo";
import {useVideoPlayer, VideoView, type VideoSource} from "expo-video";
import * as ScreenOrientation from "expo-screen-orientation";
import {StatusBar} from "expo-status-bar";
import {useKeepAwake} from "expo-keep-awake";
import {authHeaders, plexApi, type PlexMediaItem, type StreamInfo, useAllEpisodes, useMetadata} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button} from "@playarr/ui-native";
import {useSession, useUser} from "../../src/session";

/** How often Plex hears where playback is, as the web player does. */
const REPORT_MS = 10_000;

export default function Player() {
    const {id, start} = useLocalSearchParams<{ id: string; start?: string }>();
    const router = useRouter();
    const {state} = useSession();
    const user = useUser();
    const server = state.status === "signed-in" ? state.server.url : "";
    const {data: item} = useMetadata(id);
    const {data: episodes} = useAllEpisodes(item?.type === "episode" ? item.grandparentRatingKey ?? "" : "");
    const [info, setInfo] = useState<StreamInfo>();
    const [failed, setFailed] = useState<string>();
    const [now, setNow] = useState(0);
    const transcoding = useRef(false);
    const startedAt = useRef<number | null>(null);
    useKeepAwake();

    const player = useVideoPlayer(null, p => {
        p.timeUpdateEventInterval = 1;
        p.staysActiveInBackground = false;
    });
    const {status, error} = useEvent(player, "statusChange", {status: player.status});

    // Landscape while playing, back to the phone's own way on leaving
    useEffect(() => {
        void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        return () => void ScreenOrientation.unlockAsync();
    }, []);

    const load = useCallback(async (transcode: boolean) => {
        transcoding.current = transcode;
        const stream = transcode
            ? await plexApi.getStreamUrl(id, "1080p", false, false)
            : await plexApi.getStreamUrl(id, undefined, true, false);
        setInfo(stream);
        const source: VideoSource = {
            uri: `${server}${stream.url}`,
            headers: authHeaders(),
            contentType: stream.type === "direct" ? "progressive" : "hls",
            metadata: {title: item?.title, artist: item?.grandparentTitle},
        };
        await player.replaceAsync(source);
        player.play();
    }, [id, server, player, item?.title, item?.grandparentTitle]);

    // Start once the item is known (for its resume point)
    useEffect(() => {
        if (!item || !server) return;
        startedAt.current = start != null ? Number(start) : (item.viewOffset ?? 0);
        load(false).catch(() => load(true)).catch(e => setFailed(e instanceof Error ? e.message : String(e)));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [item?.ratingKey, server]);

    // Seek to the resume point once the stream can play
    useEffect(() => {
        if (status === "readyToPlay" && startedAt.current != null) {
            if (startedAt.current > 0) player.currentTime = startedAt.current / 1000;
            startedAt.current = null;
        }
        if (status === "error") {
            if (!transcoding.current) {
                // The phone can't play this file as it is: ask Plex to convert it
                load(true).catch(e => setFailed(e instanceof Error ? e.message : String(e)));
            } else {
                setFailed(error?.message ?? "This video can't be played.");
            }
        }
    }, [status, error, player, load]);

    useEffect(() => {
        const sub = player.addListener("timeUpdate", e => setNow(e.currentTime));
        return () => sub.remove();
    }, [player]);

    // Tell Plex how far along we are, and that we stopped when leaving
    const report = useCallback((stateName: "playing" | "paused" | "stopped") => {
        if (!item || user.isGuest || !player.duration) return;
        plexApi.updateTimeline({
            ratingKey: item.ratingKey, key: item.key, state: stateName,
            time: Math.floor(player.currentTime * 1000), duration: Math.floor(player.duration * 1000),
        }).catch(() => undefined);
    }, [item, user.isGuest, player]);

    useEffect(() => {
        const timer = setInterval(() => report(player.playing ? "playing" : "paused"), REPORT_MS);
        const playing = player.addListener("playingChange", e => report(e.isPlaying ? "playing" : "paused"));
        return () => {
            clearInterval(timer);
            playing.remove();
        };
    }, [player, report]);

    // Keep a paused transcode alive, as the web player does
    useEffect(() => {
        if (!info?.session) return;
        const session = info.session;
        const timer = setInterval(() => !player.playing && void plexApi.pingTranscode(session).catch(() => undefined), 30_000);
        return () => clearInterval(timer);
    }, [info?.session, player]);

    // The player is released before this screen's cleanup runs, so the stop
    // report uses the last position and length it gave.
    const last = useRef({time: 0, duration: 0});
    useEffect(() => {
        const sub = player.addListener("timeUpdate", e => {
            last.current = {time: e.currentTime, duration: player.duration || last.current.duration};
        });
        return () => sub.remove();
    }, [player]);
    useEffect(() => {
        if (!item || user.isGuest) return;
        return () => {
            const {time, duration} = last.current;
            if (duration) plexApi.sendStopBeacon(item.ratingKey, item.key, Math.floor(time * 1000), Math.floor(duration * 1000));
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [item?.ratingKey, user.isGuest]);

    // The next episode, for Up next and the end of this one
    const next: PlexMediaItem | undefined = (() => {
        if (!item || item.type !== "episode" || !episodes) return undefined;
        const i = episodes.findIndex(e => e.ratingKey === item.ratingKey);
        return i >= 0 ? episodes[i + 1] : undefined;
    })();
    const playNext = useCallback(() => {
        if (next) router.replace({pathname: "/player/[id]", params: {id: next.ratingKey, start: "0"}});
    }, [next, router]);

    useEffect(() => {
        // Only a real ending: a stream that fails at once can also report its end
        const sub = player.addListener("playToEnd", () => {
            if (!player.duration || player.currentTime < player.duration - 5) return;
            if (next) playNext();
            else router.back();
        });
        return () => sub.remove();
    }, [player, next, playNext, router]);

    const ms = now * 1000;
    const intro = item?.Marker?.find(m => m.type === "intro" && ms >= m.startTimeOffset && ms < m.endTimeOffset - 1000);
    const credits = item?.Marker?.find(m => m.type === "credits" && ms >= m.startTimeOffset);

    return (
        <View className="flex-1 bg-black">
            <StatusBar hidden/>
            <VideoView player={player} style={{flex: 1}} nativeControls contentFit="contain"
                       allowsPictureInPicture startsPictureInPictureAutomatically
                       fullscreenOptions={{enable: false}}/>

            <View className="absolute top-3 left-3 right-3 flex-row items-center gap-2" pointerEvents="box-none">
                <Button variant="flat" pill icon="mdi:arrow-left" accessibilityLabel="Back" onPress={() => router.back()}/>
                <View className="flex-1" pointerEvents="none">
                    {item?.type === "episode" ? <Text className="text-default-400 text-xs" numberOfLines={1}>{item.grandparentTitle} · S{item.parentIndex} E{item.index}</Text> : null}
                    <Text className="text-white text-base font-semibold" numberOfLines={1}>{item?.title}</Text>
                </View>
                {transcoding.current && info ? <Text className="text-default-400 text-xs">Converting to 1080p</Text> : null}            </View>

            {(status === "loading" || !info) && !failed ? (
                <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
                    <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
                </View>
            ) : null}

            {failed ? (
                <View className="absolute inset-0 items-center justify-center gap-3 bg-black/80 px-10">
                    <Text className="text-white text-lg font-semibold">Can't play this</Text>
                    <Text className="text-default-400 text-sm text-center">{failed}</Text>
                    <Button variant="flat" onPress={() => router.back()}>Go back</Button>
                </View>
            ) : null}

            <View className="absolute bottom-24 right-6 gap-2 items-end" pointerEvents="box-none">
                {intro ? (
                    <Button color="primary" icon="mdi:skip-forward" onPress={() => {
                        player.currentTime = intro.endTimeOffset / 1000;
                    }}>Skip intro</Button>
                ) : null}
                {credits && next ? <Button color="primary" icon="mdi:skip-next" onPress={playNext}>Next episode</Button> : null}
            </View>
        </View>
    );
}
