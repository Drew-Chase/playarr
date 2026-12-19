// The TV player's side panels, one per button of the control row, the TV's
// versions of the phone's player panel (apps/mobile/src/player/Panel.tsx):
// Episodes of the season, Up next (the next and previous titles, and the
// queue), Chapters, Audio & subtitles, Quality and version (with this TV's
// height limit), Speed and Fit. Each is a SidePanel of radio rows, which keeps
// focus inside and closes on Back; the row chosen now takes focus first.
import {Text} from "react-native";
import {type PlexChapter, type PlexMedia, type PlexMediaItem, type PlexStream, useChildren, versionDetail, versionNames} from "@playarr/core";
import {clock, MAX_HEIGHTS, type MaxHeight, QUALITIES, type Quality, SPEEDS} from "@playarr/player-native";
import {SidePanel} from "@playarr/ui-native";
import {formatDuration} from "@playarr/app-native";
import {textStyle} from "../Page";
import {Choice, Group, Row} from "../library/ui";

/** "party" is Watch together's panel (src/party): starting a party, or the party with its invite. */
export type PanelKind = "episodes" | "next" | "chapters" | "tracks" | "quality" | "speed" | "fit" | "party";

/** How the picture fills the screen, as the phone's and the web's Fit / Crop / Fill. */
export const FITS = [
    {key: "contain", title: "Fit", note: "The whole picture, with bars"},
    {key: "cover", title: "Crop", note: "Fill the screen, cutting the edges"},
    {key: "fill", title: "Stretch", note: "Fill the screen, out of shape"},
] as const;
export type Fit = (typeof FITS)[number]["key"];

/** Where the picture fit is kept on this TV (the player and Settings › Playback read it); the phone uses the same key. */
export const FIT_KEY = "playarr.player.fit";

const streamTitle = (s: PlexStream) => s.extendedDisplayTitle || s.displayTitle || s.language || `Track ${s.index ?? s.id}`;

/** The season's episodes; the one playing is marked and focused first. */
export function EpisodesPanel({item, onPick, onClose}: { item: PlexMediaItem; onPick: (episode: PlexMediaItem) => void; onClose: () => void }) {
    const {data: episodes, isLoading} = useChildren(item.parentRatingKey ?? "");
    return (
        <SidePanel isOpen animated={false} onClose={onClose} title={item.parentTitle || `Season ${item.parentIndex ?? ""}`}>
            {isLoading ? <Text className="text-default-500 px-3" style={textStyle("body")}>Loading the episodes…</Text> : null}
            {(episodes ?? []).map(e => {
                const current = e.ratingKey === item.ratingKey;
                return (
                    <Row key={e.ratingKey} icon={current ? "mdi:volume-high" : e.viewCount && !e.viewOffset ? "mdi:check-circle" : "mdi:play-circle-outline"}
                         title={`${e.index ?? ""}. ${e.title}`} detail={[current ? "Playing" : undefined, formatDuration(e.duration)].filter(Boolean).join(" · ") || undefined}
                         selected={current} hasTVPreferredFocus={current}
                         onPress={() => (current ? onClose() : onPick(e))}/>
                );
            })}
        </SidePanel>
    );
}

const subtitleOf = (it: PlexMediaItem) => (it.type === "episode" ? `${it.grandparentTitle ?? ""} · S${it.parentIndex} · E${it.index}` : it.year ? String(it.year) : undefined);

/**
 * What plays next and before, from the queue while this title is in it, else
 * the show's episodes; then the whole queue, where a title can be picked or
 * the queue cleared; holding OK on a queued title takes it out, as the
 * phone's remove button does.
 */
export function UpNextPanel({next, previous, fromQueue, queue, index, onPlay, onRemove, onClear, onClose}: {
    next?: PlexMediaItem;
    previous?: PlexMediaItem;
    fromQueue: boolean;
    queue: PlexMediaItem[];
    index: number;
    onPlay: (item: PlexMediaItem) => void;
    /** Take the queued title at an index out. */
    onRemove: (index: number) => void;
    onClear: () => void;
    onClose: () => void;
}) {
    return (
        <SidePanel isOpen animated={false} onClose={onClose} title="Up next">
            {next ? (
                <>
                    <Group title={fromQueue ? "Next in the queue" : "Next episode"}/>
                    <Row icon="mdi:skip-next" title={next.title} detail={subtitleOf(next)} hasTVPreferredFocus onPress={() => onPlay(next)}/>
                </>
            ) : <Text className="text-default-500 px-3" style={textStyle("body")}>Nothing plays after this.</Text>}
            {previous ? (
                <>
                    <Group title={fromQueue ? "Before in the queue" : "Previous episode"}/>
                    <Row icon="mdi:skip-previous" title={previous.title} detail={subtitleOf(previous)} hasTVPreferredFocus={!next} onPress={() => onPlay(previous)}/>
                </>
            ) : null}
            {queue.length ? (
                <>
                    <Group title="Queue · hold OK to remove a title"/>
                    {queue.map((it, n) => {
                        const current = n === index;
                        return (
                            <Row key={`${it.ratingKey}-${n}`} icon={current ? "mdi:volume-high" : "mdi:playlist-play"} title={it.title}
                                 detail={[current ? "Playing" : undefined, subtitleOf(it)].filter(Boolean).join(" · ") || undefined}
                                 selected={current} onPress={() => (current ? onClose() : onPlay(it))}
                                 onLongPress={current ? undefined : () => onRemove(n)}/>
                        );
                    })}
                    <Row icon="mdi:playlist-remove" title="Clear the queue" onPress={onClear}/>
                </>
            ) : null}
        </SidePanel>
    );
}

/** A chapter's name, as the web's chapter list gives it. */
const chapterTitle = (c: PlexChapter, n: number) => c.tag?.trim() || `Chapter ${c.index ?? n + 1}`;

/**
 * The file's chapters, the web's Chapters in the player's settings menu: the
 * one playing now is marked and focused first; picking one plays from its start.
 */
export function ChaptersPanel({chapters, now, onPick, onClose}: {
    chapters: PlexChapter[];
    /** Where playback is (seconds). */
    now: number;
    onPick: (seconds: number) => void;
    onClose: () => void;
}) {
    const at = chapters.findIndex(c => now * 1000 >= c.startTimeOffset && now * 1000 < c.endTimeOffset);
    return (
        <SidePanel isOpen animated={false} onClose={onClose} title="Chapters">
            {chapters.map((c, n) => (
                <Row key={c.id ?? n} icon={n === at ? "mdi:volume-high" : "mdi:bookmark-outline"} title={chapterTitle(c, n)}
                     detail={[n === at ? "Playing" : undefined, clock(c.startTimeOffset / 1000)].filter(Boolean).join(" · ")}
                     selected={n === at} hasTVPreferredFocus={n === Math.max(0, at)}
                     onPress={() => onPick(c.startTimeOffset / 1000)}/>
            ))}
        </SidePanel>
    );
}

/** Audio, then subtitles (with Off), as Plex has them; choosing saves the choice in Plex and reloads where you are. */
export function TracksPanel({streams, onAudio, onSubtitle, onAddSubtitles, onClose}: {
    streams: PlexStream[];
    onAudio: (id: number) => void;
    onSubtitle: (id: number | null) => void;
    /** Find subtitles online; left out without the permission. */
    onAddSubtitles?: () => void;
    onClose: () => void;
}) {
    const audio = streams.filter(s => s.streamType === 2);
    const subtitles = streams.filter(s => s.streamType === 3);
    const noSubtitles = !subtitles.some(s => s.selected);
    const firstAudio = audio.find(s => s.selected) ?? audio[0];
    return (
        <SidePanel isOpen animated={false} onClose={onClose} title="Audio & subtitles">
            <Group title="Audio"/>
            {audio.length ? audio.map(s => (
                <Choice key={s.id} title={streamTitle(s)} on={!!s.selected} hasTVPreferredFocus={s === firstAudio}
                        onPress={() => (s.selected ? onClose() : onAudio(s.id))}/>
            )) : <Text className="text-default-500 px-3" style={textStyle("body")}>One track</Text>}
            <Group title="Subtitles"/>
            <Choice title="Off" on={noSubtitles} hasTVPreferredFocus={!audio.length} onPress={() => (noSubtitles ? onClose() : onSubtitle(null))}/>
            {subtitles.map(s => (
                <Choice key={s.id} title={streamTitle(s)} detail={s.key ? "From a file" : undefined} on={!!s.selected}
                        onPress={() => (s.selected ? onClose() : onSubtitle(s.id))}/>
            ))}
            {onAddSubtitles ? <Row icon="mdi:plus" title="Add subtitles" onPress={onAddSubtitles}/> : null}
        </SidePanel>
    );
}

/**
 * The version (when there are several), the quality of this stream, and how
 * tall a picture this TV plays as it is, saved on the TV ("This TV").
 */
export function QualityPanel({versions, versionId, onVersion, quality, qualities, originalNote, onQuality, maxHeight, onMaxHeight, onClose}: {
    versions: PlexMedia[];
    versionId: number;
    onVersion: (mediaId: number) => void;
    quality: Quality;
    qualities: readonly (typeof QUALITIES)[number][];
    originalNote?: string;
    onQuality: (q: Quality) => void;
    maxHeight: MaxHeight;
    onMaxHeight: (h: MaxHeight) => void;
    onClose: () => void;
}) {
    const names = versionNames(versions);
    return (
        <SidePanel isOpen animated={false} onClose={onClose} title="Quality and version">
            {versions.length > 1 ? (
                <>
                    <Group title="Version"/>
                    {versions.map((m, i) => (
                        <Choice key={m.id} title={names[i]} detail={versionDetail(m)} on={Number(m.id) === versionId}
                                onPress={() => (Number(m.id) === versionId ? onClose() : onVersion(Number(m.id)))}/>
                    ))}
                </>
            ) : null}
            <Group title="Quality"/>
            {qualities.map(q => (
                <Choice key={q.key} title={q.title} detail={q.key === "original" ? originalNote ?? q.note : q.note} on={quality === q.key}
                        hasTVPreferredFocus={quality === q.key} onPress={() => (quality === q.key ? onClose() : onQuality(q.key))}/>
            ))}
            <Group title="This TV plays up to"/>
            {MAX_HEIGHTS.map(h => (
                <Choice key={String(h.key)} title={h.title} detail={h.note} on={maxHeight === h.key}
                        onPress={() => maxHeight !== h.key && onMaxHeight(h.key)}/>
            ))}
        </SidePanel>
    );
}

export function SpeedPanel({speed, onSpeed, onClose}: { speed: number; onSpeed: (s: number) => void; onClose: () => void }) {
    return (
        <SidePanel isOpen animated={false} onClose={onClose} title="Speed">
            {SPEEDS.map(s => (
                <Choice key={s} title={s === 1 ? "Normal" : `${s}×`} on={speed === s} hasTVPreferredFocus={speed === s}
                        onPress={() => (speed === s ? onClose() : onSpeed(s))}/>
            ))}
        </SidePanel>
    );
}

export function FitPanel({fit, onFit, onClose}: { fit: Fit; onFit: (f: Fit) => void; onClose: () => void }) {
    return (
        <SidePanel isOpen animated={false} onClose={onClose} title="Fit">
            {FITS.map(f => (
                <Choice key={f.key} title={f.title} detail={f.note} on={fit === f.key} hasTVPreferredFocus={fit === f.key}
                        onPress={() => (fit === f.key ? onClose() : onFit(f.key))}/>
            ))}
        </SidePanel>
    );
}
