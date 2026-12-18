// The player's side panel, sliding in from the right as landscape players do:
// audio and subtitles side by side, quality, speed and picture, or the queue.
import type {ReactNode} from "react";
import {Pressable, ScrollView, Text, View} from "react-native";
import {type PlexMedia, type PlexMediaItem, type PlexStream, versionDetail, versionName} from "@playarr/core";
import {QUALITIES, type Quality, SPEEDS} from "@playarr/player-native";
import {colors} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";

export type PanelKind = "tracks" | "settings" | "queue";

/** How the picture fills the screen, as the web's Fit / Crop / Fill. */
export const FITS = [
    {key: "contain", title: "Fit"},
    {key: "cover", title: "Crop"},
    {key: "fill", title: "Stretch"},
] as const;
export type Fit = (typeof FITS)[number]["key"];

// The qualities and speeds are the shared player's; Settings › Playback reads them from here too
export {QUALITIES, SPEEDS, type Quality};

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

export function Panel({kind, streams, onAudio, onSubtitle, onAddSubtitles, quality, qualities = QUALITIES, originalNote, onQuality, speed, onSpeed, fit, onFit, versions = [], versionId, onVersion, queue, onClose}: {
    kind: PanelKind;
    streams: PlexStream[];
    onAudio: (id: number) => void;
    /** null turns them off. */
    onSubtitle: (id: number | null) => void;
    quality: Quality;
    /** The qualities this title can play in on this phone. */
    qualities?: readonly (typeof QUALITIES)[number][];
    /** What the file is, under Original. */
    originalNote?: string;
    onQuality: (q: Quality) => void;
    speed: number;
    onSpeed: (s: number) => void;
    fit: Fit;
    onFit: (f: Fit) => void;
    /** Find subtitles online for this title; left out without the permission. */
    onAddSubtitles?: () => void;
    queue?: { items: PlexMediaItem[]; index: number; onPick: (item: PlexMediaItem) => void; onRemove: (index: number) => void; onClear: () => void };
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
            <View className="bg-content1 border-l border-divider pt-3 pb-2" style={{width: kind === "settings" ? 340 : 480}}>
                <View className="flex-row items-center justify-between pl-5 pr-2 pb-2">
                    <Text className="text-white text-base font-semibold">{kind === "tracks" ? "Audio & subtitles" : kind === "queue" ? "Queue" : "Playback"}</Text>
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
                            {onAddSubtitles ? (
                                <Pressable onPress={onAddSubtitles} accessibilityRole="button"
                                           className="flex-row items-center gap-3 px-3 py-2.5 rounded-medium active:bg-white/10">
                                    <View className="w-5"><Icon icon="mdi:plus" size={20} color={colors.primary.DEFAULT}/></View>
                                    <Text className="text-primary text-sm font-medium">Add subtitles</Text>
                                </Pressable>
                            ) : null}
                        </Column>
                    </View>
                ) : kind === "queue" ? (
                    <ScrollView className="flex-1 px-2" showsVerticalScrollIndicator={false}>
                        {queue?.items.length ? queue.items.map((it, n) => {
                            const current = n === queue.index;
                            return (
                                <View key={`${it.ratingKey}-${n}`} className={`flex-row items-center gap-2 pl-3 pr-1 py-1.5 rounded-medium ${current ? "bg-white/10" : ""}`}>
                                    <Pressable className="flex-1 flex-row items-center gap-3" disabled={current} accessibilityRole="button"
                                               onPress={() => queue.onPick(it)}>
                                        <View className="w-5">{current ? <Icon icon="mdi:volume-high" size={18} color={colors.primary.DEFAULT}/> : null}</View>
                                        <View className="flex-1">
                                            <Text className={current ? "text-white text-sm font-semibold" : "text-white/80 text-sm"} numberOfLines={1}>{it.title}</Text>
                                            {it.type === "episode" ? <Text className="text-default-500 text-xs" numberOfLines={1}>
                                                {it.grandparentTitle} · S{it.parentIndex} E{it.index}</Text> : null}
                                        </View>
                                    </Pressable>
                                    {!current ? <Button size="sm" variant="light" pill icon="mdi:close" accessibilityLabel={`Remove ${it.title}`}
                                                        onPress={() => queue.onRemove(n)}/> : null}
                                </View>
                            );
                        }) : <Text className="text-default-500 text-sm px-3">Nothing queued. Add titles with Play next or Add to queue in their menu.</Text>}
                        {queue?.items.length ? (
                            <View className="px-3 pt-3 pb-2 items-start">
                                <Button size="sm" variant="flat" icon="mdi:playlist-remove" onPress={queue.onClear}>Clear queue</Button>
                            </View>
                        ) : null}
                    </ScrollView>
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
                        {qualities.map(q => (
                            <Row key={q.key} title={q.title} note={q.key === "original" ? originalNote ?? q.note : q.note} selected={quality === q.key} onPress={() => quality !== q.key && onQuality(q.key)}/>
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
                        <Text className="text-default-500 text-xs font-semibold uppercase tracking-wider px-3 pt-4 pb-2">Picture</Text>
                        <View className="flex-row flex-wrap gap-2 px-3 pb-4">
                            {FITS.map(f => (
                                <Pressable key={f.key} onPress={() => onFit(f.key)} accessibilityRole="radio" accessibilityState={{selected: fit === f.key}}
                                           className={`px-3 py-1.5 rounded-full border ${fit === f.key ? "border-primary bg-primary/20" : "border-default-300"}`}>
                                    <Text className={fit === f.key ? "text-primary text-sm font-semibold" : "text-white/80 text-sm"}>{f.title}</Text>
                                </Pressable>
                            ))}
                        </View>
                    </ScrollView>
                )}
            </View>
        </View>
    );
}
