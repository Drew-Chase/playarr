// Who is watching what on Plex right now, like the web's Now playing
// (apps/web/src/pages/Activity.tsx and components/activity/SessionDetails.tsx):
// a card per stream with its poster, progress, how video and audio reach the
// player, and who is watching on what. Needs dashboard.view; stopping a stream
// needs streams.terminate. The server checks both again.
import {Alert, Image, Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {plexApi, type PlexNowPlaying, type PlexStreamInfo} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, toast} from "@playarr/ui-native";
import {art} from "./media";
import {Empty} from "./Page";
import {useCan} from "./session";

const DECISION: Record<string, { label: string; icon: string; color: string }> = {
    directplay: {label: "Direct Play", icon: "mdi:play-circle-outline", color: colors.success.DEFAULT},
    copy: {label: "Direct Stream", icon: "mdi:swap-horizontal", color: colors.primary.DEFAULT},
    transcode: {label: "Transcode", icon: "mdi:cog-transfer-outline", color: colors.warning.DEFAULT},
    burn: {label: "Burn in", icon: "mdi:fire", color: colors.warning.DEFAULT},
};

const mbps = (kbps?: number | null) => kbps ? `${(kbps / 1000).toFixed(kbps >= 10_000 ? 0 : 1)} Mbps` : null;

function minutesLeft(s: PlexNowPlaying): string {
    const left = Math.max(0, Math.round((s.duration - s.viewOffset) / 60_000));
    if (left >= 60) return `${Math.floor(left / 60)} h ${left % 60} min left`;
    return `${left} min left`;
}

function Stream({label, info}: { label: string; info: PlexStreamInfo }) {
    const d = DECISION[info.decision] ?? DECISION.directplay;
    return (
        <View className="flex-row gap-3">
            <Text className="text-default-500 text-sm w-24">{label}</Text>
            <View className="flex-1 gap-0.5">
                <Text className="text-foreground text-sm" numberOfLines={1}>{info.title}</Text>
                <View className="flex-row items-center gap-1">
                    <Icon icon={d.icon} size={14} color={d.color}/>
                    <Text className="text-xs" style={{color: d.color}}>{d.label}</Text>
                    {info.target ? <Text className="text-default-500 text-xs flex-1" numberOfLines={1}>→ {info.target}</Text> : null}
                </View>
            </View>
        </View>
    );
}

function SessionCard({s}: { s: PlexNowPlaying }) {
    const can = useCan();
    const qc = useQueryClient();
    const stop = useMutation({
        mutationFn: () => plexApi.terminateSession(s.sessionId!, "The server's owner stopped this stream."),
        onSuccess: () => {
            void qc.invalidateQueries({queryKey: ["plex", "sessions"]});
            toast.success(`Stopped ${s.user}'s stream`);
        },
        onError: e => toast.error((e as Error).message),
    });
    const d = s.details;
    const remote = d.location ? d.location === "wan" : !s.local;
    const episode = s.type === "episode";
    const progress = s.duration ? Math.min(1, s.viewOffset / s.duration) : 0;
    const t = d.transcode;
    const hardware = !!(t && (t.hwDecoding || t.hwEncoding));
    const confirmStop = () => Alert.alert(`Stop ${s.user}'s stream?`, `${s.grandparentTitle ?? s.title} stops playing on ${s.player}.`, [
        {text: "Cancel", style: "cancel"},
        {text: "Stop", style: "destructive", onPress: () => stop.mutate()},
    ]);
    const state = s.state === "paused" ? "mdi:pause" : s.state === "buffering" ? "mdi:timer-sand" : "mdi:play";

    return (
        <View className="bg-content1 rounded-large border border-divider overflow-hidden mx-4">
            <View className="flex-row gap-3 p-3">
                <View className="w-[72px] aspect-[2/3] rounded-medium overflow-hidden bg-content2">
                    {s.thumb ? <Image source={art(s.thumb, 160, 240)} className="w-full h-full" resizeMode="cover"/> : null}
                    <View className="absolute inset-0 items-center justify-center bg-black/30">
                        <Icon icon={state} size={26} color="#fff"/>
                    </View>
                </View>
                <View className="flex-1 gap-0.5">
                    <Text className="text-foreground text-base font-semibold" numberOfLines={1}>{s.grandparentTitle ?? s.title}</Text>
                    {episode ? <Text className="text-default-500 text-sm" numberOfLines={1}>{s.title}</Text> : null}
                    <Text className="text-default-500 text-sm">
                        {episode ? `S${s.parentIndex ?? 0} · E${s.index ?? 0}` : s.year ? String(s.year) : ""}
                    </Text>
                    <Text className="text-default-500 text-sm">{minutesLeft(s)}</Text>
                </View>
                {can("streams.terminate") && s.sessionId ? (
                    <Button variant="light" pill icon="mdi:stop-circle-outline" accessibilityLabel={`Stop ${s.user}'s stream`}
                            isLoading={stop.isPending} onPress={confirmStop}/>
                ) : null}
            </View>
            <View className="h-1 bg-default-200">
                <View className="h-full" style={{width: `${progress * 100}%`, backgroundColor: colors.warning.DEFAULT}}/>
            </View>
            <View className="p-3 gap-2.5">
                {d.video ? <Stream label="Video" info={d.video}/> : null}
                {d.audio ? <Stream label="Audio" info={d.audio}/> : null}
                {d.subtitle ? <Stream label="Subtitles" info={d.subtitle}/> : null}
                {t ? (
                    <View className="flex-row gap-3">
                        <Text className="text-default-500 text-sm w-24">Transcoder</Text>
                        <Text className="text-foreground text-sm flex-1">
                            {t.speed != null ? `${t.speed.toFixed(1)}× real time` : "Running"}
                            {t.throttled ? " · throttled" : ""}
                        </Text>
                        {hardware ? <Chip>HW</Chip> : null}
                    </View>
                ) : null}
            </View>
            <View className="flex-row items-center gap-3 px-3 py-2.5 border-t border-divider">
                {s.userThumb
                    ? <Image source={{uri: s.userThumb}} className="w-8 h-8 rounded-full"/>
                    : <View className="w-8 h-8 rounded-full bg-content2 items-center justify-center"><Icon icon="mdi:account" size={18} color={colors.default[500]}/></View>}
                <View className="flex-1">
                    <Text className="text-foreground text-sm" numberOfLines={1}>{s.user}</Text>
                    <Text className="text-default-500 text-xs" numberOfLines={1}>
                        {[s.player, remote ? "Remote" : "Local", mbps(s.bandwidthKbps)].filter(Boolean).join(" · ")}
                    </Text>
                </View>
                {d.secure ? <Icon icon="mdi:lock" size={16} color={colors.default[500]}/> : null}
            </View>
        </View>
    );
}

/** Every stream on the Plex server, refreshed every few seconds. */
export function NowPlaying() {
    const {data, error, isLoading} = useQuery({
        queryKey: ["plex", "sessions"],
        queryFn: plexApi.nowPlaying,
        refetchInterval: 5000,
        retry: false,
    });
    if (error) return <Empty title="Couldn't see what's playing" text={(error as Error).message}/>;
    if (isLoading) return null;
    if (!data?.length) {
        return <Empty icon={<Icon icon="mdi:sleep" size={40} color={colors.default[400]}/>} title="Nothing playing" text="Streams show up here while someone watches."/>;
    }
    return (
        <View className="gap-3">
            <Text className="text-default-500 text-xs font-semibold uppercase px-5">
                {data.length} {data.length === 1 ? "stream" : "streams"}
            </Text>
            {data.map(s => <SessionCard key={s.sessionKey} s={s}/>)}
        </View>
    );
}
