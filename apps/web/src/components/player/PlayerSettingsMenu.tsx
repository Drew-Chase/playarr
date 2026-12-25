import {Button, Chip, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {AnimatePresence, motion} from "framer-motion";
import {useEffect, useRef, useState} from "react";
import SubtitleStyleForm from "./SubtitleStyleForm.tsx";
import {versionDetail, versionName} from "../../lib/versions.ts";
import type {PlexChapter, PlexMedia, PlexStream} from "@playarr/core";
import {useAutoSkip} from "../../hooks/usePlaybackPrefs.ts";
import {MAX_DELAY_MS, useAudioEnhance} from "../../lib/audioEnhance.ts";
import {FRAME_MODES, useDetection, useFrameMode} from "../../lib/letterbox.ts";
import {isRecapChapterTitle} from "../../lib/skipSegments.ts";
import {formatTimestamp, plexImage} from "../../lib/utils.ts";

// ── Quality data ────────────────────────────────────────────────

export interface QualityVariant {
    key: string;
    label: string;
    bitrate: string;
}

export interface QualityGroup {
    resolution: string;
    label: string;
    description?: string;
    variants: QualityVariant[];
}

export const QUALITY_GROUPS: QualityGroup[] = [
    {resolution: "original", label: "Original", variants: []},
    {resolution: "1080p", label: "1080p", variants: [
        {key: "1080p-high", label: "High", bitrate: "20 Mbps"},
        {key: "1080p-medium", label: "Med", bitrate: "12 Mbps"},
        {key: "1080p", label: "Normal", bitrate: "10 Mbps"},
        {key: "1080p-low", label: "Low", bitrate: "8 Mbps"},
    ]},
    {resolution: "720p", label: "720p", variants: [
        {key: "720p-high", label: "High", bitrate: "4 Mbps"},
        {key: "720p-medium", label: "Med", bitrate: "3 Mbps"},
        {key: "720p", label: "Normal", bitrate: "2 Mbps"},
    ]},
    {resolution: "480p", label: "480p", variants: [
        {key: "480p", label: "", bitrate: "1.5 Mbps"},
    ]},
    {resolution: "360p", label: "360p", variants: [
        {key: "360p", label: "", bitrate: "0.7 Mbps"},
    ]},
];

export const ALL_QUALITY_KEYS = QUALITY_GROUPS.flatMap(g =>
    g.variants.length > 0 ? g.variants.map(v => v.key) : [g.resolution]
);

// ── Helpers ─────────────────────────────────────────────────────

function isInGroup(quality: string, group: QualityGroup): boolean {
    if (group.variants.length === 0) return quality === group.resolution;
    return group.variants.some(v => v.key === quality);
}

/** Get a human-readable label for the current quality key */
function qualityLabel(quality: string, groups: QualityGroup[]): string {
    for (const g of groups) {
        if (g.variants.length === 0 && g.resolution === quality) return g.label;
        const v = g.variants.find(v => v.key === quality);
        if (v) return v.label ? `${g.label} ${v.label}` : g.label;
    }
    return quality;
}

// ── Animation variants ──────────────────────────────────────────

type PanelId = "main" | "speed" | "subtitles" | "audio" | "sound" | "picture" | "quality" | "version" | "chapters" | "subtitle-style";

const SLIDE_DISTANCE = 320;

const panelVariants = {
    enter: (dir: number) => ({x: dir > 0 ? SLIDE_DISTANCE : -SLIDE_DISTANCE, opacity: 0}),
    center: {x: 0, opacity: 1},
    exit: (dir: number) => ({x: dir > 0 ? -SLIDE_DISTANCE : SLIDE_DISTANCE, opacity: 0}),
};

// ── Component ───────────────────────────────────────────────────

interface PlayerSettingsMenuProps {
    subtitleStreams: PlexStream[];
    audioStreams: PlexStream[];
    quality: string;
    qualityGroups?: QualityGroup[];
    /** The files of the title, when there is more than one to choose from. */
    versions?: PlexMedia[];
    versionId?: number;
    onVersionChange?: (id: number) => void;
    onQualityChange: (q: string) => void;
    onSubtitleSelect?: (streamId: number | null) => void;
    onAudioSelect?: (streamId: number) => void;
    /** How the chosen subtitles arrive; undefined when there are none. */
    subtitleDelivery?: "text" | "burned" | "picture";
    subtitleOffset?: number;
    /** Opens the dialog to find or upload subtitles; absent when not allowed. */
    onAddSubtitles?: () => void;
    onSubtitleOffset?: (seconds: number) => void;
    chapters?: PlexChapter[];
    currentTime?: number;
    onChapterSelect?: (time: number) => void;
    /** Playback speed; absent where it can't change (watch parties). */
    speed?: number;
    onSpeedChange?: (speed: number) => void;
}

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const speedLabel = (speed: number) => speed === 1 ? "Normal" : `${speed}×`;

function chapterTitle(chapter: PlexChapter, position: number): string {
    return chapter.tag?.trim() || `Chapter ${chapter.index ?? position + 1}`;
}

export default function PlayerSettingsMenu({
    subtitleStreams,
    audioStreams,
    quality,
    qualityGroups,
    versions = [],
    versionId,
    onVersionChange,
    onQualityChange,
    onSubtitleSelect,
    onAudioSelect,
    subtitleDelivery,
    subtitleOffset = 0,
    onAddSubtitles,
    onSubtitleOffset,
    chapters = [],
    currentTime = 0,
    onChapterSelect,
    speed = 1,
    onSpeedChange,
}: PlayerSettingsMenuProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [activePanel, setActivePanel] = useState<PanelId>("main");
    const dirRef = useRef(1); // 1 = forward, -1 = back
    const menuRef = useRef<HTMLDivElement>(null);

    const groups = qualityGroups ?? QUALITY_GROUPS;

    const goTo = (panel: PanelId) => {
        dirRef.current = 1;
        setActivePanel(panel);
    };

    const goBack = () => {
        dirRef.current = -1;
        setActivePanel("main");
    };

    const handleToggle = () => {
        setIsOpen(prev => {
            if (prev) setActivePanel("main");
            return !prev;
        });
    };

    const selectQuality = (key: string) => {
        onQualityChange(key);
        setIsOpen(false);
        setActivePanel("main");
    };

    const selectChapter = (chapter: PlexChapter) => {
        onChapterSelect?.(chapter.startTimeOffset / 1000);
        setIsOpen(false);
        setActivePanel("main");
    };

    const currentChapterIndex = chapters.findIndex(
        c => currentTime >= c.startTimeOffset / 1000 && currentTime < c.endTimeOffset / 1000
    );

    // Close on click outside
    useEffect(() => {
        if (!isOpen) return;
        const handler = (e: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
                setIsOpen(false);
                setActivePanel("main");
            }
        };
        document.addEventListener("mousedown", handler);
        return () => document.removeEventListener("mousedown", handler);
    }, [isOpen]);

    // Close on Escape, before the player takes the key as leaving
    useEffect(() => {
        if (!isOpen) return;
        const handler = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault();
                setIsOpen(false);
                setActivePanel("main");
            }
        };
        document.addEventListener("keydown", handler, true);
        return () => document.removeEventListener("keydown", handler, true);
    }, [isOpen]);

    // Derive current subtitle/audio display text
    const currentSubtitle = subtitleStreams.find(s => s.selected)?.displayTitle ?? "None";
    const currentAudio = audioStreams.find(s => s.selected)?.displayTitle
        ?? audioStreams[0]?.displayTitle ?? "Default";

    return (
        <div ref={menuRef} className="relative">
            <Button isIconOnly variant="light" size="sm" className="text-white" onPress={handleToggle}>
                <Icon icon="mdi:cog" width="20"/>
            </Button>

            {isOpen && (
                <div
                    className={`absolute bottom-[calc(100%+8px)] right-0 z-[100000] rounded-large bg-content1 shadow-medium overflow-hidden transition-[width] duration-200 max-h-[min(400px,60vh)] ${
                        activePanel === "quality" || activePanel === "subtitles" || activePanel === "subtitle-style" || activePanel === "version" || activePanel === "chapters" ? "w-[320px]" : "w-[260px]"
                    }`}
                >
                    <AnimatePresence mode="popLayout" custom={dirRef.current}>
                        {activePanel === "main" && (
                            <motion.div
                                key="main"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <MainPanel
                                    subtitleStreams={subtitleStreams}
                                    audioStreams={audioStreams}
                                    currentSubtitle={currentSubtitle}
                                    currentAudio={currentAudio}
                                    currentQuality={qualityLabel(quality, groups)}
                                    currentChapter={currentChapterIndex >= 0 ? chapterTitle(chapters[currentChapterIndex], currentChapterIndex) : undefined}
                                    hasChapters={chapters.length > 0 && !!onChapterSelect}
                                    currentVersion={versions.length > 1 ? versions.filter(m => Number(m.id) === versionId).map(versionName)[0] ?? "" : undefined}
                                    canAddSubtitles={!!onAddSubtitles}
                                    currentSpeed={onSpeedChange ? speedLabel(speed) : undefined}
                                    onGoTo={goTo}
                                />
                            </motion.div>
                        )}

                        {activePanel === "subtitles" && (
                            <motion.div
                                key="subtitles"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <SubPanel title="Subtitles" onBack={goBack}>
                                    <TrackList
                                        streams={subtitleStreams}
                                        showNone
                                        onSelect={onSubtitleSelect}
                                    />
                                    {(subtitleDelivery || onAddSubtitles) && (
                                        <div className="border-t border-default-200 mt-1 pt-1">
                                            {subtitleDelivery === "text" && <OffsetRow seconds={subtitleOffset} onChange={onSubtitleOffset}/>}
                                            {subtitleDelivery && <MenuRow icon="mdi:format-size" label="Appearance" onClick={() => goTo("subtitle-style")}/>}
                                            {onAddSubtitles && <MenuRow icon="mdi:plus" label="Find or upload…" onClick={() => {
                                                setIsOpen(false);
                                                setActivePanel("main");
                                                onAddSubtitles();
                                            }}/>}
                                        </div>
                                    )}
                                </SubPanel>
                            </motion.div>
                        )}

                        {activePanel === "audio" && (
                            <motion.div
                                key="audio"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <SubPanel title="Audio" onBack={goBack}>
                                    <TrackList
                                        streams={audioStreams}
                                        onSelect={(id) => { if (id != null) onAudioSelect?.(id); }}
                                    />
                                </SubPanel>
                            </motion.div>
                        )}

                        {activePanel === "picture" && (
                            <motion.div
                                key="picture"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <SubPanel title="Picture" onBack={goBack}>
                                    <PicturePanel/>
                                </SubPanel>
                            </motion.div>
                        )}

                        {activePanel === "sound" && (
                            <motion.div
                                key="sound"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <SubPanel title="Sound" onBack={goBack}>
                                    <SoundPanel/>
                                </SubPanel>
                            </motion.div>
                        )}

                        {activePanel === "quality" && (
                            <motion.div
                                key="quality"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <SubPanel title="Quality" onBack={goBack}>
                                    <QualityPanel
                                        quality={quality}
                                        groups={groups}
                                        onSelect={selectQuality}
                                    />
                                </SubPanel>
                            </motion.div>
                        )}

                        {activePanel === "subtitle-style" && (
                            <motion.div
                                key="subtitle-style"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <SubPanel title="Subtitle appearance" onBack={() => {
                                    dirRef.current = -1;
                                    setActivePanel("subtitles");
                                }}>
                                    <div className="px-2.5 py-2 max-h-[min(320px,48vh)] overflow-y-auto">
                                        {subtitleDelivery === "burned" && (
                                            <p className="text-xs text-default-500 mb-3">These subtitles are drawn into the video, so only their size can change. The video reloads when it does.</p>
                                        )}
                                        {subtitleDelivery === "picture"
                                            ? <p className="text-xs text-default-500">These subtitles are pictures, so how they look can't change. Text subtitles can be styled.</p>
                                            : <SubtitleStyleForm sizeOnly={subtitleDelivery === "burned"}/>}
                                    </div>
                                </SubPanel>
                            </motion.div>
                        )}

                        {activePanel === "version" && (
                            <motion.div
                                key="version"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <SubPanel title="Version" onBack={goBack}>
                                    {versions.map(m => (
                                        <TrackRow key={m.id} label={versionName(m)} detail={versionDetail(m)} selected={Number(m.id) === versionId}
                                                  onClick={() => {
                                                      onVersionChange?.(Number(m.id));
                                                      setIsOpen(false);
                                                      setActivePanel("main");
                                                  }}/>
                                    ))}
                                </SubPanel>
                            </motion.div>
                        )}

                        {activePanel === "speed" && (
                            <motion.div
                                key="speed"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <SubPanel title="Speed" onBack={goBack}>
                                    {SPEEDS.map(s => (
                                        <TrackRow key={s} label={speedLabel(s)} selected={s === speed} onClick={() => {
                                            onSpeedChange?.(s);
                                            setIsOpen(false);
                                            setActivePanel("main");
                                        }}/>
                                    ))}
                                    <p className="px-2.5 pt-1 pb-1.5 text-[11px] text-default-400">Press &lt; or &gt; to change it while watching.</p>
                                </SubPanel>
                            </motion.div>
                        )}

                        {activePanel === "chapters" && (
                            <motion.div
                                key="chapters"
                                custom={dirRef.current}
                                variants={panelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{duration: 0.2, ease: "easeInOut"}}
                                className="p-1.5"
                            >
                                <SubPanel title="Chapters" onBack={goBack}>
                                    <ChapterList
                                        chapters={chapters}
                                        currentIndex={currentChapterIndex}
                                        onSelect={selectChapter}
                                    />
                                </SubPanel>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            )}
        </div>
    );
}

// ── Sub-components ──────────────────────────────────────────────

function MainPanel({
    subtitleStreams,
    audioStreams,
    currentSubtitle,
    currentAudio,
    currentQuality,
    currentChapter,
    hasChapters,
    currentVersion,
    canAddSubtitles,
    currentSpeed,
    onGoTo,
}: {
    subtitleStreams: PlexStream[];
    audioStreams: PlexStream[];
    currentSubtitle: string;
    currentAudio: string;
    currentQuality: string;
    currentChapter?: string;
    hasChapters: boolean;
    canAddSubtitles: boolean;
    /** Undefined when there is only one version. */
    currentVersion?: string;
    /** Undefined when the speed can't change. */
    currentSpeed?: string;
    onGoTo: (panel: PanelId) => void;
}) {
    const [autoSkipIntro, setAutoSkipIntro] = useAutoSkip("intro");
    const [autoSkipRecap, setAutoSkipRecap] = useAutoSkip("recap");

    return (
        <div className="flex flex-col">
            {(subtitleStreams.length > 0 || canAddSubtitles) && (
                <MenuRow
                    icon="mdi:subtitles"
                    label="Subtitles"
                    value={currentSubtitle}
                    onClick={() => onGoTo("subtitles")}
                />
            )}
            {audioStreams.length > 1 && (
                <MenuRow
                    icon="mdi:speaker"
                    label="Audio"
                    value={currentAudio}
                    onClick={() => onGoTo("audio")}
                />
            )}
            {currentSpeed !== undefined && (
                <MenuRow icon="mdi:play-speed" label="Speed" value={currentSpeed} onClick={() => onGoTo("speed")}/>
            )}
            <SoundRow onClick={() => onGoTo("sound")}/>
            <PictureRow onClick={() => onGoTo("picture")}/>
            <MenuRow
                icon="mdi:quality-high"
                label="Quality"
                value={currentQuality}
                onClick={() => onGoTo("quality")}
            />
            {currentVersion !== undefined && (
                <MenuRow icon="mdi:filmstrip-box-multiple" label="Version" value={currentVersion} onClick={() => onGoTo("version")}/>
            )}
            {hasChapters && (
                <MenuRow
                    icon="mdi:format-list-numbered"
                    label="Chapters"
                    value={currentChapter}
                    onClick={() => onGoTo("chapters")}
                />
            )}
            <div className="border-t border-default-200 my-1"/>
            <ToggleRow
                icon="mdi:skip-next-circle-outline"
                label="Auto-skip intro"
                selected={autoSkipIntro}
                onChange={setAutoSkipIntro}
            />
            <ToggleRow
                icon="mdi:history"
                label="Auto-skip recap"
                selected={autoSkipRecap}
                onChange={setAutoSkipRecap}
            />
        </div>
    );
}

function PictureRow({onClick}: { onClick: () => void }) {
    const [mode] = useFrameMode();
    return <MenuRow icon="mdi:aspect-ratio" label="Picture" value={FRAME_MODES.find(m => m.key === mode)?.label} onClick={onClick}/>;
}

const ratioText = (r: number) => `${r.toFixed(2).replace(/0$/, "")}:1`;

/** Fit, crop the black bars, fill, or a fixed 2.39:1 crop; for this browser only. */
function PicturePanel() {
    const [mode, setMode] = useFrameMode();
    const detection = useDetection();
    const status = mode !== "crop" ? null
        : detection.state === "bars" ? (detection.mixed
            ? `This part is ${ratioText(detection.ratio)}. The shape changes during this title, and the crop follows it.`
            : `Found bars: the film is ${ratioText(detection.ratio)}`)
        : detection.state === "none" ? (detection.mixed
            ? "No black bars in this part. The shape changes during this title, and the crop follows it."
            : "No black bars in this picture")
        : detection.state === "unavailable" ? "This browser won't let Playarr look at the picture. Try Crop to 2.39:1."
        : "Looking for black bars…";
    return (
        <div className="flex flex-col">
            {FRAME_MODES.map(m => (
                <button key={m.key} type="button" onClick={() => setMode(m.key)}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm hover:bg-default-100 transition-colors w-full text-left">
                    <Icon icon={mode === m.key ? "mdi:radiobox-marked" : "mdi:radiobox-blank"} width="18"
                          className={mode === m.key ? "text-primary shrink-0" : "text-default-500 shrink-0"}/>
                    <span className="flex-1 min-w-0">
                        <span className="block font-medium">{m.label}</span>
                        <span className="block text-xs text-default-500">{m.hint}</span>
                    </span>
                </button>
            ))}
            {status && <p className="px-2.5 pt-1 pb-1.5 text-xs text-default-500">{status}</p>}
            <p className="px-2.5 pb-1.5 text-[11px] text-default-400">Press Z to switch. Only changes what you see.</p>
        </div>
    );
}

function SoundRow({onClick}: { onClick: () => void }) {
    const [sound] = useAudioEnhance();
    const on = [sound.voices && "Voices", sound.leveling && "Leveled", sound.delayMs > 0 && `+${sound.delayMs} ms`].filter(Boolean);
    return <MenuRow icon="mdi:tune-vertical" label="Sound" value={on.length ? on.join(", ") : "Normal"} onClick={onClick}/>;
}

/** Boost voices, leveling and an audio delay: personal, for this browser only. */
function SoundPanel() {
    const [sound, setSound] = useAudioEnhance();
    const step = (by: number) => setSound({delayMs: Math.min(MAX_DELAY_MS, Math.max(0, sound.delayMs + by))});
    return (
        <div className="flex flex-col">
            <ToggleRow icon="mdi:account-voice" label="Boost voices" selected={sound.voices} onChange={voices => setSound({voices})}/>
            <p className="px-2.5 pl-[38px] -mt-1 mb-1 text-xs text-default-500">Clearer dialogue over music and effects</p>
            <ToggleRow icon="mdi:equalizer" label="Volume leveling" selected={sound.leveling} onChange={leveling => setSound({leveling})}/>
            <p className="px-2.5 pl-[38px] -mt-1 mb-1 text-xs text-default-500">Quieter explosions, louder whispers</p>
            <div className="flex items-center gap-2.5 px-2.5 py-1.5 text-sm">
                <Icon icon="mdi:timer-sync-outline" width="18" className="text-default-500 shrink-0"/>
                <span className="font-medium flex-1">Audio delay</span>
                <Button size="sm" isIconOnly variant="flat" aria-label="Less delay" isDisabled={sound.delayMs <= 0} onPress={() => step(-50)}>
                    <Icon icon="mdi:minus" width="16"/>
                </Button>
                <span className="w-14 text-center tabular-nums text-xs">{sound.delayMs} ms</span>
                <Button size="sm" isIconOnly variant="flat" aria-label="More delay" isDisabled={sound.delayMs >= MAX_DELAY_MS} onPress={() => step(50)}>
                    <Icon icon="mdi:plus" width="16"/>
                </Button>
            </div>
            <p className="px-2.5 pl-[38px] -mt-1 mb-1 text-xs text-default-500">If voices come before lips move, delay the sound to match</p>
        </div>
    );
}

function ToggleRow({icon, label, selected, onChange}: {
    icon: string;
    label: string;
    selected: boolean;
    onChange: (selected: boolean) => void;
}) {
    return (
        <div className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-sm w-full">
            <Icon icon={icon} width="18" className="text-default-500 shrink-0"/>
            <span className="font-medium flex-1">{label}</span>
            <Switch size="sm" aria-label={label} isSelected={selected} onValueChange={onChange}/>
        </div>
    );
}

function ChapterList({chapters, currentIndex, onSelect}: {
    chapters: PlexChapter[];
    currentIndex: number;
    onSelect: (chapter: PlexChapter) => void;
}) {
    const activeRef = useRef<HTMLButtonElement>(null);

    // Bring the playing chapter into view when the panel opens
    useEffect(() => {
        activeRef.current?.scrollIntoView({block: "nearest"});
    }, []);

    return (
        <div className="flex flex-col max-h-[min(300px,50vh)] overflow-y-auto">
            {chapters.map((chapter, i) => {
                const active = i === currentIndex;
                return (
                    <button
                        key={chapter.id ?? i}
                        ref={active ? activeRef : undefined}
                        className={`flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-sm w-full text-left transition-colors
                            ${active ? "bg-primary/20 text-primary" : "hover:bg-default-100"}`}
                        onClick={() => onSelect(chapter)}
                    >
                        {chapter.thumb ? (
                            <img
                                src={plexImage(chapter.thumb, 160, 90)}
                                alt=""
                                loading="lazy"
                                className="w-16 aspect-video rounded object-cover bg-default-200 shrink-0"
                            />
                        ) : (
                            <span className="w-6 text-center text-xs text-default-400 shrink-0">{i + 1}</span>
                        )}
                        <div className="flex flex-col min-w-0 flex-1">
                            <span className="truncate font-medium">{chapterTitle(chapter, i)}</span>
                            <span className="text-xs text-default-400">
                                {formatTimestamp(chapter.startTimeOffset)}
                                {isRecapChapterTitle(chapter.tag) && " · Recap"}
                            </span>
                        </div>
                    </button>
                );
            })}
        </div>
    );
}

function MenuRow({icon, label, value, onClick}: {
    icon: string;
    label: string;
    value?: string;
    onClick: () => void;
}) {
    return (
        <button
            className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm hover:bg-default-100 transition-colors w-full text-left"
            onClick={onClick}
        >
            <Icon icon={icon} width="18" className="text-default-500 shrink-0"/>
            <span className="font-medium flex-1">{label}</span>
            {value && (
                <span className="text-xs text-default-400 truncate max-w-[100px]">{value}</span>
            )}
            <Icon icon="mdi:chevron-right" width="16" className="text-default-400 shrink-0"/>
        </button>
    );
}

/** Shows subtitles earlier or later, for files that are out of sync. */
function OffsetRow({seconds, onChange}: { seconds: number; onChange?: (seconds: number) => void }) {
    const step = (by: number) => onChange?.(Math.max(-60, Math.min(60, Math.round((seconds + by) * 10) / 10)));
    const label = seconds === 0 ? "In sync" : `${Math.abs(seconds).toFixed(1)} s ${seconds > 0 ? "later" : "earlier"}`;
    return (
        <div className="flex items-center gap-2.5 px-2.5 py-1.5 text-sm">
            <Icon icon="mdi:timer-sync-outline" width="18" className="text-default-500 shrink-0"/>
            <span className="font-medium flex-1">Timing</span>
            <button type="button" aria-label="Show subtitles earlier" className="w-7 h-7 flex items-center justify-center rounded-full bg-default-100 hover:bg-default-200"
                    onClick={e => step(e.shiftKey ? -1 : -0.1)}><Icon icon="mdi:minus" width="16"/></button>
            <button type="button" aria-live="polite" title="Shift-click the buttons for whole seconds; click here to reset" onClick={() => onChange?.(0)}
                    className="text-xs text-default-500 hover:text-foreground w-[76px] text-center tabular-nums">{label}</button>
            <button type="button" aria-label="Show subtitles later" className="w-7 h-7 flex items-center justify-center rounded-full bg-default-100 hover:bg-default-200"
                    onClick={e => step(e.shiftKey ? 1 : 0.1)}><Icon icon="mdi:plus" width="16"/></button>
        </div>
    );
}

function SubPanel({title, onBack, children}: {
    title: string;
    onBack: () => void;
    children: React.ReactNode;
}) {
    return (
        <div className="flex flex-col">
            <button
                className="flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-default-100 transition-colors text-sm font-medium mb-0.5"
                onClick={onBack}
            >
                <Icon icon="mdi:chevron-left" width="18"/>
                {title}
            </button>
            <div className="border-t border-default-200 pt-1">
                {children}
            </div>
        </div>
    );
}

function TrackList({streams, showNone, onSelect}: {
    streams: PlexStream[];
    showNone?: boolean;
    onSelect?: (streamId: number | null) => void;
}) {
    const noneSelected = !streams.some(s => s.selected);
    return (
        <div className="flex flex-col max-h-[min(280px,50vh)] overflow-y-auto">
            {showNone && (
                <TrackRow label="None" selected={noneSelected} onClick={() => onSelect?.(null)}/>
            )}
            {streams.map((stream) => {
                // Build label: "Language (CODEC)" for subtitles, displayTitle for audio
                const codec = stream.codec?.toUpperCase();
                const label = stream.streamType === 3 && codec
                    ? `${stream.displayTitle || stream.language || `Track ${stream.id}`} (${codec})`
                    : stream.displayTitle || stream.language || `Track ${stream.id}`;
                // Show title as secondary line if it differs from displayTitle
                const detail = stream.streamType === 3 && stream.title ? stream.title : undefined;

                return (
                    <TrackRow
                        key={stream.id}
                        label={label}
                        detail={detail}
                        selected={!!stream.selected}
                        onClick={() => onSelect?.(stream.id)}
                    />
                );
            })}
        </div>
    );
}

function TrackRow({label, detail, selected, onClick}: {
    label: string;
    detail?: string;
    selected: boolean;
    onClick?: () => void;
}) {
    return (
        <button
            className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-sm w-full text-left transition-colors
                ${selected ? "text-primary" : "hover:bg-default-100"}`}
            onClick={onClick}
        >
            <span className="w-4 shrink-0">
                {selected && <Icon icon="mdi:check" width="16"/>}
            </span>
            <div className="flex flex-col min-w-0">
                <span className="truncate">{label}</span>
                {detail && <span className="text-xs text-default-400 truncate">{detail}</span>}
            </div>
        </button>
    );
}

function QualityPanel({quality, groups, onSelect}: {
    quality: string;
    groups: QualityGroup[];
    onSelect: (key: string) => void;
}) {
    return (
        <div className="flex flex-col gap-0.5 max-h-[min(300px,50vh)] overflow-y-auto">
            {groups.map((group) => {
                const isActive = isInGroup(quality, group);

                // Original or single-variant: simple clickable row
                if (group.variants.length <= 1) {
                    const key = group.variants[0]?.key ?? group.resolution;
                    const bitrate = group.variants[0]?.bitrate;
                    return (
                        <button
                            key={group.resolution}
                            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-sm transition-colors text-left
                                ${isActive ? "bg-primary/20 text-primary" : "hover:bg-default-100"}`}
                            onClick={() => onSelect(key)}
                        >
                            <div className="flex items-center gap-2.5">
                                <span className="w-4 shrink-0">
                                    {isActive && <Icon icon="mdi:check" width="16"/>}
                                </span>
                                <span className="font-medium">{group.label}</span>
                            </div>
                            <span className="text-xs text-default-400 ml-2">
                                {group.description ?? bitrate}
                            </span>
                        </button>
                    );
                }

                // Multi-variant: resolution label + bitrate chips
                return (
                    <div
                        key={group.resolution}
                        className={`px-2.5 py-1.5 rounded-lg transition-colors
                            ${isActive ? "bg-primary/10" : ""}`}
                    >
                        <div className="flex items-center gap-2.5 mb-1">
                            <span className="w-4 shrink-0">
                                {isActive && <Icon icon="mdi:check" width="16" className="text-primary"/>}
                            </span>
                            <span className={`text-sm font-medium ${isActive ? "text-primary" : ""}`}>
                                {group.label}
                            </span>
                        </div>
                        <div className="flex gap-1 flex-wrap ml-[26px]">
                            {group.variants.map((v) => (
                                <Chip
                                    key={v.key}
                                    size="sm"
                                    variant={quality === v.key ? "solid" : "flat"}
                                    color={quality === v.key ? "primary" : "default"}
                                    className="cursor-pointer text-[11px] h-5"
                                    onClick={() => onSelect(v.key)}
                                >
                                    {v.label ? `${v.label} ${v.bitrate}` : v.bitrate}
                                </Chip>
                            ))}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
