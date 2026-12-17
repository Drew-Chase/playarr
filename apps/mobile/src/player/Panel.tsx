// The player's side panel, sliding in from the right as landscape players do:
// audio and subtitles side by side, or quality and speed.
import type {ReactNode} from "react";
import {Pressable, ScrollView, Text, View} from "react-native";
import {type PlexMedia, type PlexStream, versionDetail, versionName} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";

export type PanelKind = "tracks" | "settings";

export const QUALITIES = [
    {key: "original", title: "Original", note: "The file as it is"},
    {key: "1080p", title: "1080p", note: "10 Mbps"},
    {key: "720p", title: "720p", note: "2 Mbps"},
    {key: "480p", title: "480p", note: "1.5 Mbps"},
] as const;
export type Quality = (typeof QUALITIES)[number]["key"];

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function Row({title, note, selected, onPress}: { title: string; note?: string; selected: boolean; onPress: () => void }) {
    return (
        <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{selected}}
                   className="flex-row items-center gap-3 px-3 py-2.5 rounded-medium active:bg-white/10">
            <View className="w-5">{selected ? <Icon icon="mdi:check" size={20} color={colors.primary.DEFAULT}/> : null}</View>
            <View className="flex-1">
                <Text className={selected ? "text-white text-sm font-semibold" : "text-white/80 text-sm"} numberOfLines={1}>{title}</Text>
                {note ? <Text className="text-default-500 text-xs" numberOfLines={1}>{note}</Text> : null}
            </View>
        </Pressable>
    );
}

function Column({title, children}: { title: string; children: ReactNode }) {
    return (
        <View className="flex-1 min-w-0">
            <Text className="text-default-500 text-xs font-semibold uppercase tracking-wider px-3 pb-1">{title}</Text>
            <ScrollView showsVerticalScrollIndicator={false}>{children}</ScrollView>
        </View>
    );
}

const streamTitle = (s: PlexStream) => s.extendedDisplayTitle || s.displayTitle || s.language || `Track ${s.index ?? s.id}`;

export function Panel({kind, streams, onAudio, onSubtitle, quality, onQuality, speed, onSpeed, versions = [], versionId, onVersion, onClose}: {
    kind: PanelKind;
    streams: PlexStream[];
    onAudio: (id: number) => void;
    /** null turns them off. */
    onSubtitle: (id: number | null) => void;
    quality: Quality;
    onQuality: (q: Quality) => void;
    speed: number;
    onSpeed: (s: number) => void;
    /** The files of the title; the picker shows when there is more than one. */
    versions?: PlexMedia[];
    versionId?: number;
    onVersion?: (mediaId: number) => void;
    onClose: () => void;
}) {
    const audio = streams.filter(s => s.streamType === 2);
    const subtitles = streams.filter(s => s.streamType === 3);
    const noSubtitles = !subtitles.some(s => s.selected);

    return (
        <View className="absolute inset-0 flex-row">
            <Pressable className="flex-1" onPress={onClose} accessibilityLabel="Close"/>
            <View className="bg-content1 border-l border-divider pt-3 pb-2" style={{width: kind === "tracks" ? 480 : 340}}>
                <View className="flex-row items-center justify-between pl-5 pr-2 pb-2">
                    <Text className="text-white text-base font-semibold">{kind === "tracks" ? "Audio & subtitles" : "Playback"}</Text>
                    <Button variant="light" pill icon="mdi:close" accessibilityLabel="Close" onPress={onClose}/>
                </View>
                {kind === "tracks" ? (
                    <View className="flex-1 flex-row gap-2 px-2">
                        <Column title="Audio">
                            {audio.length ? audio.map(s => (
                                <Row key={s.id} title={streamTitle(s)} selected={!!s.selected} onPress={() => !s.selected && onAudio(s.id)}/>
                            )) : <Text className="text-default-500 text-sm px-3">One track</Text>}
                        </Column>
                        <Column title="Subtitles">
                            <Row title="Off" selected={noSubtitles} onPress={() => !noSubtitles && onSubtitle(null)}/>
                            {subtitles.map(s => (
                                <Row key={s.id} title={streamTitle(s)} note={s.key ? "From a file" : undefined} selected={!!s.selected}
                                     onPress={() => !s.selected && onSubtitle(s.id)}/>
                            ))}
                        </Column>
                    </View>
                ) : (
                    <ScrollView className="flex-1 px-2" showsVerticalScrollIndicator={false}>
                        {versions.length > 1 ? (
                            <>
                                <Text className="text-default-500 text-xs font-semibold uppercase tracking-wider px-3 pb-1">Version</Text>
                                {versions.map(m => (
                                    <Row key={m.id} title={versionName(m)} note={versionDetail(m)} selected={Number(m.id) === versionId}
                                         onPress={() => Number(m.id) !== versionId && onVersion?.(Number(m.id))}/>
                                ))}
                                <View className="h-4"/>
                            </>
                        ) : null}
                        <Text className="text-default-500 text-xs font-semibold uppercase tracking-wider px-3 pb-1">Quality</Text>
                        {QUALITIES.map(q => (
                            <Row key={q.key} title={q.title} note={q.note} selected={quality === q.key} onPress={() => quality !== q.key && onQuality(q.key)}/>
                        ))}
                        <Text className="text-default-500 text-xs font-semibold uppercase tracking-wider px-3 pt-4 pb-2">Speed</Text>
                        <View className="flex-row flex-wrap gap-2 px-3">
                            {SPEEDS.map(s => (
                                <Pressable key={s} onPress={() => onSpeed(s)} accessibilityRole="radio" accessibilityState={{selected: speed === s}}
                                           className={`px-3 py-1.5 rounded-full border ${speed === s ? "border-primary bg-primary/20" : "border-default-300"}`}>
                                    <Text className={speed === s ? "text-primary text-sm font-semibold" : "text-white/80 text-sm"}>{s === 1 ? "Normal" : `${s}×`}</Text>
                                </Pressable>
                            ))}
                        </View>
                    </ScrollView>
                )}
            </View>
        </View>
    );
}
