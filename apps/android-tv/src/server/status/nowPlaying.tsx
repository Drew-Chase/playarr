// Now playing on the TV, the phone's NowPlaying (apps/mobile/src/NowPlaying.tsx)
// and so the web's: every stream on the Plex server with its progress, who
// watches on what, and how video, audio and subtitles reach the player. OK
// opens a stream's details; people with streams.terminate can stop it there,
// after a confirm. Needs dashboard.view; the server checks both again.
import {Image, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {plexApi, type PlexNowPlaying, type PlexStreamInfo} from "@playarr/core";
import {colors} from "@playarr/theme";
import {toast} from "@playarr/ui-native";
import {art, errorText, kbpsLabel, STOP_STREAM_MESSAGE, STREAM_DECISION, streamTimeLeft, useCan} from "@playarr/app-native";
import {Empty, Failed, Group, ListRow, Loading, Note, SectionPage, useConfirm} from "../kit";
import {afterPanel, LongPanel, PanelLine, useShown} from "./ui";

const STATE = {
    playing: {label: "Playing", icon: "mdi:play"},
    paused: {label: "Paused", icon: "mdi:pause"},
    buffering: {label: "Buffering", icon: "mdi:timer-sand"},
} as const;

const titleOf = (s: PlexNowPlaying) => s.grandparentTitle ?? s.title;
const subtitleOf = (s: PlexNowPlaying) => (s.type === "episode" ? `S${s.parentIndex ?? 0} · E${s.index ?? 0} · ${s.title}` : s.year ? String(s.year) : undefined);
const remoteOf = (s: PlexNowPlaying) => (s.details.location ? s.details.location === "wan" : !s.local);

function StreamLine({label, info}: { label: string; info: PlexStreamInfo }) {
    const d = STREAM_DECISION[info.decision] ?? STREAM_DECISION.directplay;
    return <PanelLine title={`${label}: ${info.title}`} icon={d.icon} iconColor={d.color} detail={[d.label, info.target ? `→ ${info.target}` : null].filter(Boolean).join(" ")}/>;
}

function StreamPanel({s, onClose, onStop}: { s: PlexNowPlaying | null; onClose: () => void; onStop: (s: PlexNowPlaying) => void }) {
    const can = useCan();
    if (!s) return <LongPanel isOpen={false} onClose={onClose} title=""/>;
    const d = s.details;
    const t = d.transcode;
    const hardware = !!(t && (t.hwDecoding || t.hwEncoding));
    return (
        <LongPanel isOpen onClose={onClose} title={titleOf(s)}
                   head={s.thumb ? (
                       <View className="rounded-medium overflow-hidden bg-content2" style={{width: 96, aspectRatio: 2 / 3}}>
                           <Image source={art(s.thumb, 192, 288)} style={{width: "100%", height: "100%"}} resizeMode="cover"/>
                       </View>
                   ) : undefined}
                   facts={[
                       ...subtitleOf(s) ? [{label: s.type === "episode" ? "Episode" : "Year", value: subtitleOf(s)!}] : [],
                       {label: "Watching", value: s.user},
                       {label: "On", value: s.player},
                       {label: "State", value: `${STATE[s.state as keyof typeof STATE]?.label ?? s.state} · ${streamTimeLeft(s)}`},
                       {label: "Network", value: [remoteOf(s) ? "Remote" : "Local", kbpsLabel(s.bandwidthKbps), d.secure ? "Secure" : null].filter(Boolean).join(" · ")},
                       ...t ? [{label: "Transcoder", value: [t.speed != null ? `${t.speed.toFixed(1)}× real time` : "Running", t.throttled ? "throttled" : null,
                           hardware ? "hardware" : null].filter(Boolean).join(" · ")}] : [],
                   ]}
                   actions={can("streams.terminate") && s.sessionId ? [{
                       label: "Stop this stream", icon: "mdi:stop-circle-outline", danger: true, detail: `${s.user} sees that the server's owner stopped it`,
                       onPress: () => {
                           onClose();
                           afterPanel(() => onStop(s));
                       },
                   }] : undefined}>
            {d.video ? <StreamLine label="Video" info={d.video}/> : null}
            {d.audio ? <StreamLine label="Audio" info={d.audio}/> : null}
            {d.subtitle ? <StreamLine label="Subtitles" info={d.subtitle}/> : null}
        </LongPanel>
    );
}

export default function NowPlaying() {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const panel = useShown<string>();
    const {data, error, isLoading, refetch} = useQuery({queryKey: ["plex", "sessions"], queryFn: plexApi.nowPlaying, refetchInterval: 5000, retry: false});
    const stop = useMutation({
        mutationFn: (s: PlexNowPlaying) => plexApi.terminateSession(s.sessionId!, STOP_STREAM_MESSAGE),
        onSuccess: (_d, s) => {
            void qc.invalidateQueries({queryKey: ["plex", "sessions"]});
            toast.success(`Stopped ${s.user}'s stream`);
        },
        onError: e => toast.error(errorText(e)),
    });
    const askStop = (s: PlexNowPlaying) => confirm.ask({
        title: `Stop ${s.user}'s stream?`,
        message: `${titleOf(s)} stops playing on ${s.player}.`,
        confirmLabel: "Stop",
        onConfirm: () => stop.mutate(s),
    });
    // The open stream is read from the latest list, so its details keep up; it closes when the stream ends
    const open = data?.find(s => s.sessionKey === panel.shown) ?? null;

    return (
        <SectionPage>
            {isLoading ? <Loading/> : error ? (
                <Failed title="Couldn't see what's playing" error={error} onRetry={() => void refetch()}/>
            ) : !data?.length ? (
                <Empty icon="mdi:sleep" title="Nothing playing" text="Streams show up here while someone watches."/>
            ) : (
                <Group title={`${data.length} ${data.length === 1 ? "stream" : "streams"}`}>
                    {data.map(s => {
                        const state = STATE[s.state as keyof typeof STATE] ?? STATE.playing;
                        const video = s.details.video ? STREAM_DECISION[s.details.video.decision] : undefined;
                        return (
                            <ListRow key={s.sessionKey} title={titleOf(s)} subtitle={subtitleOf(s)} icon={state.icon}
                                     iconColor={s.state === "paused" ? colors.warning.DEFAULT : undefined}
                                     meta={[s.user, s.player, remoteOf(s) ? "Remote" : "Local", streamTimeLeft(s)]}
                                     status={video ? {label: video.label, tone: video.label === "Transcode" || video.label === "Burn in" ? "warning" : video.label === "Direct Play" ? "success" : "primary"} : undefined}
                                     progress={s.duration ? Math.min(1, s.viewOffset / s.duration) : 0}
                                     onPress={() => panel.open(s.sessionKey)}/>
                        );
                    })}
                </Group>
            )}
            {data?.length ? <Note>Refreshed every few seconds. OK on a stream shows how it reaches the player.</Note> : null}
            <StreamPanel s={open} onClose={panel.close} onStop={askStop}/>
            {confirm.dialog}
        </SectionPage>
    );
}
