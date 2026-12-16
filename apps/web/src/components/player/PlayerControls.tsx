import {Button, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {formatTimestamp} from "../../lib/utils.ts";
import type {BifData, PlexChapter, PlexMedia, PlexStream, WatchPartyParticipant} from "../../lib/types.ts";
import PlayerSettingsMenu, {type QualityGroup} from "./PlayerSettingsMenu.tsx";
import SeekBar, {type TimelineMarker} from "./SeekBar.tsx";
import ParticipantsPopover from "./ParticipantsPopover.tsx";
import VolumeControl from "./VolumeControl.tsx";
import {motion} from "framer-motion";
import {createContext, memo, useContext, useEffect, useRef, useState} from "react";
import {MemoryRouter, UNSAFE_LocationContext, UNSAFE_RouteContext, useLocation, useNavigate, useParams, useSearchParams} from "react-router-dom";
import type {NavigateFunction, SetURLSearchParams} from "react-router-dom";
import {HeroUIProvider} from "@heroui/react";
import {AppRoutes} from "../../main.tsx";
import {usePlayer} from "../../providers/PlayerProvider.tsx";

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

                {/* Content Drawer */}
                <ContentDrawer/>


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

// Context to pass main BrowserRouter functions into the MemoryRouter tree
const DrawerContext = createContext<{
    mainNavigate: NavigateFunction;
    mainSetSearchParams: SetURLSearchParams;
}>(null!);

// Syncs MemoryRouter location → main URL's "from" search param
function DrawerLocationSync()
{
    const location = useLocation();
    const {mainSetSearchParams} = useContext(DrawerContext);

    useEffect(() =>
    {
        // Don't sync player routes — handled by DrawerPlayerRedirect
        if (location.pathname.startsWith("/player/")) return;

        mainSetSearchParams(prev =>
        {
            const params = new URLSearchParams(prev);
            const newFrom = location.pathname + location.search;
            if (params.get("from") === newFrom) return prev;
            params.set("from", newFrom);
            return params;
        }, {replace: true});
    }, [location.pathname, location.search, mainSetSearchParams]);

    return null;
}

// Intercepts /player/:id navigation inside the drawer and redirects to the main router
function DrawerPlayerRedirect()
{
    const {id} = useParams();
    const drawerLocation = useLocation();
    const drawerNavigate = useNavigate();
    const {mainNavigate} = useContext(DrawerContext);
    const handled = useRef(false);

    useEffect(() =>
    {
        if (handled.current) return;
        handled.current = true;

        const fromInDrawer = new URLSearchParams(drawerLocation.search).get("from") || "/";
        mainNavigate(`/player/${id}?from=${encodeURIComponent(fromInDrawer)}`, {replace: true});
        drawerNavigate(fromInDrawer, {replace: true});
    }, [id, drawerLocation.search, mainNavigate, drawerNavigate]);

    return null;
}

// Drawer's independent route tree
function DrawerRoutes()
{
    const navigate = useNavigate();
    return (
        <HeroUIProvider navigate={navigate}>
            <AppRoutes playerElement={<DrawerPlayerRedirect/>}/>
        </HeroUIProvider>
    );
}

const ContentDrawer = memo(function ContentDrawer()
{
    const {isDrawerOpen: isOpen, setIsDrawerOpen: setIsOpen} = usePlayer();
    const [searchParams, setSearchParams] = useSearchParams();
    const mainNavigate = useNavigate();
    const pageToLoad = searchParams.get("from") || "/";

    // Only mount router content while open; unmount after close animation finishes
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setMounted(true);
        } else {
            const timer = setTimeout(() => setMounted(false), 500);
            return () => clearTimeout(timer);
        }
    }, [isOpen]);

    return (
        <motion.div
            className={`fixed left-0 top-0 w-full h-full z-[20] items-center flex flex-col ${isOpen ? "" : "pointer-events-none"}`}
            initial={{transform: "translateY(calc(100% - 40px))"}}
            animate={{transform: isOpen ? "translateY(0px)" : "translateY(calc(100% - 40px))"}}
            transition={{duration: 0.3}}
        >
            <Tooltip content={"Toggle content drawer"} delay={1000} closeDelay={0}>
                <Button isIconOnly variant={"light"} onPress={() => setIsOpen(!isOpen)} className={"h-10 pointer-events-auto"}>
                    <Icon icon="mdi:chevron-up" width="20" className={"data-[open=true]:rotate-180 transition-transform duration-500"} data-open={isOpen}/>
                </Button>
            </Tooltip>
            <div className={"w-full h-full overflow-y-auto bg-black/30 backdrop-blur-lg data-[open=false]:opacity-0 transition-opacity duration-500 [&_nav]:!sticky"} data-open={isOpen}>
                {mounted && (
                    <DrawerContext.Provider value={{mainNavigate, mainSetSearchParams: setSearchParams}}>
                        {/* Reset the parent BrowserRouter context so MemoryRouter can mount independently */}
                        <UNSAFE_LocationContext.Provider value={null as any}>
                            <UNSAFE_RouteContext.Provider value={{outlet: null, matches: [], isDataRoute: false}}>
                                <MemoryRouter initialEntries={[pageToLoad]}>
                                    <DrawerLocationSync/>
                                    <DrawerRoutes/>
                                </MemoryRouter>
                            </UNSAFE_RouteContext.Provider>
                        </UNSAFE_LocationContext.Provider>
                    </DrawerContext.Provider>
                )}
            </div>
        </motion.div>
    );
});