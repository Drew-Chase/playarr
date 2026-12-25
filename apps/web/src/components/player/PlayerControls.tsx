import {Button, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {formatTimestamp} from "../../lib/utils.ts";
import type {BifData, PlexChapter, PlexMedia, PlexStream, WatchPartyParticipant} from "@playarr/core";
import PlayerSettingsMenu, {type QualityGroup} from "./PlayerSettingsMenu.tsx";
import SeekBar, {type TimelineMarker} from "./SeekBar.tsx";
import ParticipantsPopover from "./ParticipantsPopover.tsx";
import VolumeControl from "./VolumeControl.tsx";

/** The clock time playback reaches the end, e.g. "3:02 PM", to the minute. */
function endTime(remainingSecs: number, rate = 1): string
{
    const ms = (Math.max(0, remainingSecs) / (rate > 0 ? rate : 1)) * 1000;
    return new Date(Date.now() + ms).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
}

interface PlayerControlsProps
{
    isPlaying: boolean;
    currentTime: number;
    bufferedTime: number;
    duration: number;
    volume: number;
    isMuted: boolean;
    isFullscreen: boolean;
    visible: boolean;
    subtitleStreams: PlexStream[];
    audioStreams: PlexStream[];
    quality: string;
    qualityGroups?: QualityGroup[];
    versions?: PlexMedia[];
    versionId?: number;
    onVersionChange?: (id: number) => void;
    bifData: BifData | null;
    onTogglePlay: () => void;
    onSeek: (time: number) => void;
    onVolumeChange: (vol: number) => void;
    onMuteToggle: () => void;
    onToggleFullscreen: () => void;
    onQualityChange: (q: string) => void;
    onSubtitleSelect?: (streamId: number | null) => void;
    onAudioSelect?: (streamId: number) => void;
    /** How the chosen subtitles arrive; undefined when there are none. */
    subtitleDelivery?: "text" | "burned" | "picture";
    subtitleOffset?: number;
    onAddSubtitles?: () => void;
    onSubtitleOffset?: (seconds: number) => void;
    chapters?: PlexChapter[];
    markers?: TimelineMarker[];
    isInParty?: boolean;
    participants?: WatchPartyParticipant[];
    hostUserId?: number;
    bufferingUsers?: Set<number>;
    onToggleQueue?: () => void;
    onNext?: () => void;
    onPrevious?: () => void;
    hasNext?: boolean;
    hasPrevious?: boolean;
    syncStatus?: "in_sync" | "syncing" | "disconnected";
    displayRate?: number;
    onDragChange?: (isDragging: boolean) => void;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
    isShuffled?: boolean;
    onToggleShuffle?: () => void;
    speed?: number;
    onSpeedChange?: (speed: number) => void;
    /** Absent where the browser has no picture-in-picture. */
    onTogglePip?: () => void;
    isPip?: boolean;
    /** Back to the app, with the video still playing in the corner. */
    onMinimize?: () => void;
}

export default function PlayerControls({
                                           isPlaying,
                                           currentTime,
                                           bufferedTime,
                                           duration,
                                           volume,
                                           isMuted,
                                           isFullscreen,
                                           visible,
                                           subtitleStreams,
                                           audioStreams,
                                           quality,
                                           qualityGroups,
                                           versions,
                                           versionId,
                                           onVersionChange,
                                           bifData,
                                           onTogglePlay,
                                           onSeek,
                                           onVolumeChange,
                                           onMuteToggle,
                                           onToggleFullscreen,
                                           onQualityChange,
                                           onSubtitleSelect,
                                           onAudioSelect,
                                           subtitleDelivery,
                                           subtitleOffset,
                                           onAddSubtitles,
                                           onSubtitleOffset,
                                           chapters,
                                           markers,
                                           isInParty,
                                           participants,
                                           hostUserId,
                                           bufferingUsers,
                                           onToggleQueue,
                                           onNext,
                                           onPrevious,
                                           hasNext,
                                           hasPrevious,
                                           syncStatus,
                                           displayRate,
                                           onDragChange,
                                           onMouseEnter,
                                           onMouseLeave,
                                           isShuffled,
                                           onToggleShuffle,
                                           speed,
                                           onSpeedChange,
                                           onTogglePip,
                                           isPip,
                                           onMinimize,
                                       }: PlayerControlsProps)
{
    return (
        <div
            className={`absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 to-transparent p-4 transition-opacity duration-300 ${
                visible ? "opacity-100" : "opacity-0 pointer-events-none"
            }`}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
        >
            {/* Seek bar with hover previews */}
            <SeekBar
                currentTime={currentTime}
                bufferedTime={bufferedTime}
                duration={duration}
                bifData={bifData}
                onSeek={onSeek}
                onDragChange={onDragChange}
                markers={markers}
            />

            <div className="flex items-center justify-between">
                {/* Left controls */}
                <div className="flex items-center gap-1">
                    {hasPrevious !== undefined && (
                        <Button
                            isIconOnly
                            variant="light"
                            size="sm"
                            onPress={onPrevious}
                            isDisabled={!hasPrevious}
                            className="text-white"
                        >
                            <Icon icon="mdi:skip-previous" width="24"/>
                        </Button>
                    )}
                    <Button
                        isIconOnly
                        variant="light"
                        size="sm"
                        onPress={onTogglePlay}
                        className="text-white"
                    >
                        <Icon icon={isPlaying ? "mdi:pause" : "mdi:play"} width="24"/>
                    </Button>
                    {hasNext !== undefined && (
                        <Button
                            isIconOnly
                            variant="light"
                            size="sm"
                            onPress={onNext}
                            isDisabled={!hasNext}
                            className="text-white"
                        >
                            <Icon icon="mdi:skip-next" width="24"/>
                        </Button>
                    )}

                    {/* Volume */}
                    <VolumeControl
                        volume={volume}
                        isMuted={isMuted}
                        onVolumeChange={onVolumeChange}
                        onMuteToggle={onMuteToggle}
                        onDragChange={onDragChange}
                    />

                    <span className="text-white text-xs ml-2">
                        {formatTimestamp(currentTime * 1000)} / {formatTimestamp(duration * 1000)}
                        {duration > 0 && (
                            <span className="text-white/60" title="When this ends at the current speed">
                                {" "}- {endTime(duration - currentTime, displayRate ?? speed)}
                            </span>
                        )}
                    </span>
                    {isInParty && syncStatus && (
                        <div className="flex items-center gap-1.5 ml-2">
                            <span className={`text-xs px-1.5 py-0.5 rounded ${
                                syncStatus === "in_sync" ? "bg-green-500/20 text-green-400" :
                                    syncStatus === "syncing" ? "bg-yellow-500/20 text-yellow-400" :
                                        "bg-red-500/20 text-red-400"
                            }`}>
                                {syncStatus === "in_sync" ? "In sync" :
                                    syncStatus === "syncing" ? "Syncing..." :
                                        "Connecting..."}
                            </span>
                            {displayRate !== undefined && displayRate !== 1 && (
                                <span className="text-xs px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-400">
                                    {displayRate.toFixed(2)}x
                                </span>
                            )}
                        </div>
                    )}
                </div>

                {/* Right controls */}
                <div className="flex items-center gap-1">
                    <PlayerSettingsMenu
                        subtitleStreams={subtitleStreams}
                        audioStreams={audioStreams}
                        quality={quality}
                        qualityGroups={qualityGroups}
                        versions={versions}
                        versionId={versionId}
                        onVersionChange={onVersionChange}
                        onQualityChange={onQualityChange}
                        onSubtitleSelect={onSubtitleSelect}
                        onAudioSelect={onAudioSelect}
                        subtitleDelivery={subtitleDelivery}
                        subtitleOffset={subtitleOffset}
                        onAddSubtitles={onAddSubtitles}
                        onSubtitleOffset={onSubtitleOffset}
                        chapters={chapters}
                        currentTime={currentTime}
                        onChapterSelect={onSeek}
                        speed={speed}
                        onSpeedChange={onSpeedChange}
                    />
                    {isInParty && participants && hostUserId !== undefined && (
                        <ParticipantsPopover participants={participants} hostUserId={hostUserId} bufferingUsers={bufferingUsers}/>
                    )}
                    {onToggleShuffle && (
                        <Button
                            isIconOnly
                            variant="light"
                            size="sm"
                            onPress={onToggleShuffle}
                            className={isShuffled ? "text-primary" : "text-white"}
                        >
                            <Icon icon="mdi:shuffle-variant" width="20"/>
                        </Button>
                    )}
                    {onToggleQueue && (
                        <Button
                            isIconOnly
                            variant="light"
                            size="sm"
                            onPress={onToggleQueue}
                            className="text-white"
                        >
                            <Icon icon="mdi:playlist-play" width="20"/>
                        </Button>
                    )}
                    {onMinimize && (
                        <Tooltip content="Mini player (I)" delay={600} closeDelay={0}>
                            <Button isIconOnly variant="light" size="sm" onPress={onMinimize} aria-label="Mini player" className="text-white">
                                <Icon icon="mdi:arrow-collapse" width="20"/>
                            </Button>
                        </Tooltip>
                    )}
                    {onTogglePip && (
                        <Tooltip content={isPip ? "Back to the player (P)" : "Picture in picture (P)"} delay={600} closeDelay={0}>
                            <Button isIconOnly variant="light" size="sm" onPress={onTogglePip}
                                    aria-label={isPip ? "Leave picture in picture" : "Picture in picture"}
                                    className={isPip ? "text-primary" : "text-white"}>
                                <Icon icon={isPip ? "mdi:picture-in-picture-bottom-right" : "mdi:picture-in-picture-bottom-right-outline"} width="20"/>
                            </Button>
                        </Tooltip>
                    )}
                    <Button
                        isIconOnly
                        variant="light"
                        size="sm"
                        onPress={onToggleFullscreen}
                        className="text-white"
                    >
                        <Icon icon={isFullscreen ? "mdi:fullscreen-exit" : "mdi:fullscreen"} width="20"/>
                    </Button>
                </div>
            </div>
        </div>
    );
}
