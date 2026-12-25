import {useEffect, useRef, useState} from "react";
import {useNavigate} from "react-router-dom";
import {useQuery} from "@tanstack/react-query";
import {Icon} from "@iconify-icon/react";
import type {PlexMediaItem} from "@playarr/core";
import {formatDuration} from "../../lib/utils.ts";
import {plexApi} from "@playarr/core";
import {CREDITS_PADDING, CREDITS_VIDEO_WIDTH} from "../../lib/playerStage.ts";

const CARD_GAP = 16;
/** Posters never grow past this, however large the screen. */
const CARD_MAX_HEIGHT = 330;
/** Below this they are too small to recognise, so the row is left out. */
const CARD_MIN_HEIGHT = 120;
/** Room the row needs besides its posters: the heading, each card's title and year, the page dots. */
const HEADING_HEIGHT = 40;
const CAPTION_HEIGHT = 44;
const DOTS_HEIGHT = 20;
const COUNTDOWN = 10;

interface CreditsOverlayProps {
    nextEpisode: PlexMediaItem;
    artUrl: string;
    onPlayNext: () => void;
    relatedId: string;
    /** False for watch party members: only the host advances, so their countdown stays paused. */
    canAutoplay?: boolean;
}

/**
 * The end credits screen: the video shrinks into the top left corner (the
 * player's stage does that; this screen only leaves the room), with what is up
 * next and a row of related titles. Everything is sized from the space there
 * is, so nothing clips on a small or oddly shaped window.
 */
export default function CreditsOverlay({nextEpisode, artUrl, onPlayNext, relatedId, canAutoplay = true}: CreditsOverlayProps) {
    const navigate = useNavigate();
    const [countdown, setCountdown] = useState(COUNTDOWN);
    const [userPaused, setUserPaused] = useState(false);
    const timerPaused = userPaused || !canAutoplay;
    const playNextRef = useRef(onPlayNext);
    playNextRef.current = onPlayNext;

    useEffect(() => {
        if (timerPaused) return;
        const interval = window.setInterval(() => setCountdown(prev => Math.max(0, prev - 1)), 1000);
        return () => clearInterval(interval);
    }, [timerPaused]);

    const advanced = useRef(false);
    useEffect(() => {
        if (countdown > 0 || timerPaused || advanced.current) return;
        advanced.current = true;
        playNextRef.current();
    }, [countdown, timerPaused]);

    const {data: related} = useQuery({
        queryKey: ["plex", "related", relatedId],
        queryFn: () => plexApi.getRelated(relatedId),
        enabled: !!relatedId,
        staleTime: 5 * 60 * 1000,
    });
    const relatedItems = related?.slice(0, 12) ?? [];
    const hasRelated = relatedItems.length > 0;

    // The row's posters are as tall as its space allows, up to a maximum
    const rowRef = useRef<HTMLDivElement>(null);
    const [row, setRow] = useState({width: 0, height: 0});
    useEffect(() => {
        const el = rowRef.current;
        if (!el) return;
        const measure = () => setRow(old => old.width === el.clientWidth && old.height === el.clientHeight ? old : {width: el.clientWidth, height: el.clientHeight});
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const cardHeight = Math.min(CARD_MAX_HEIGHT, Math.floor(row.height - HEADING_HEIGHT - CAPTION_HEIGHT - DOTS_HEIGHT));
    const cardWidth = Math.round((cardHeight * 2) / 3);
    const showRelated = hasRelated && cardHeight >= CARD_MIN_HEIGHT && row.width >= cardWidth;
    const perPage = showRelated ? Math.max(1, Math.floor((row.width + CARD_GAP) / (cardWidth + CARD_GAP))) : 1;
    const totalPages = Math.max(1, Math.ceil(relatedItems.length / perPage));
    // Only whole posters show: the strip is as wide as one page of them
    const pageWidth = Math.min(perPage, relatedItems.length) * (cardWidth + CARD_GAP) - CARD_GAP;

    const [page, setPage] = useState(0);
    const [hovering, setHovering] = useState(false);
    const activePage = Math.min(page, totalPages - 1);
    // The last page stays full: it ends on the last poster and doesn't start a row of one
    const firstShown = Math.max(0, Math.min(activePage * perPage, relatedItems.length - perPage));

    // Moves on every 5 s, unless the pointer is over it
    useEffect(() => {
        if (!showRelated || totalPages <= 1 || hovering) return;
        const interval = window.setInterval(() => setPage(p => (Math.min(p, totalPages - 1) + 1) % totalPages), 5000);
        return () => clearInterval(interval);
    }, [showRelated, totalPages, hovering]);

    return (
        <div className="absolute inset-0 z-30">
            <div className="absolute inset-0">
                {artUrl ? <img src={artUrl} alt="" className="h-full w-full object-cover"/> : <div className="h-full w-full bg-content1"/>}
                <div className="absolute inset-0 bg-black/70"/>
            </div>

            <div
                className="absolute inset-0 grid grid-cols-1 gap-x-8 gap-y-6 grid-rows-[auto_minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_minmax(320px,min(680px,40vw))] md:grid-rows-[auto_minmax(0,1fr)]"
                style={{padding: CREDITS_PADDING}}
            >
                {/* Room for the small video, which the player draws here */}
                <div aria-hidden className="aspect-video" style={{width: CREDITS_VIDEO_WIDTH}}/>

                {/* You may also like */}
                <div
                    ref={rowRef}
                    className="flex min-h-0 min-w-0 flex-col justify-end overflow-hidden max-md:hidden"
                    onMouseEnter={() => setHovering(true)}
                    onMouseLeave={() => setHovering(false)}
                >
                    {showRelated && (
                        <>
                            <p className="flex items-center text-lg font-semibold text-white" style={{height: HEADING_HEIGHT}}>You may also like</p>
                            <div className="overflow-hidden" style={{width: pageWidth}}>
                                <div
                                    className="flex transition-transform duration-500 ease-in-out motion-reduce:transition-none"
                                    style={{gap: CARD_GAP, transform: `translateX(-${firstShown * (cardWidth + CARD_GAP)}px)`}}
                                >
                                    {relatedItems.map(item => (
                                        <button
                                            key={item.ratingKey}
                                            type="button"
                                            className="group shrink-0 cursor-pointer text-left outline-none"
                                            style={{width: cardWidth}}
                                            onClick={() => navigate(`/detail/${item.ratingKey}`)}
                                            data-href={`/detail/${item.ratingKey}`}
                                        >
                                            <div className="relative overflow-hidden rounded-lg bg-content3 ring-primary group-focus-visible:ring-2" style={{height: cardHeight}}>
                                                <img
                                                    src={`/api/media/${item.ratingKey}/thumb`}
                                                    alt=""
                                                    loading="lazy"
                                                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                                                />
                                                <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/40">
                                                    <Icon icon="mdi:information-outline" width="32" className="text-white/0 transition-colors group-hover:text-white/90"/>
                                                </div>
                                            </div>
                                            <div className="pt-2" style={{height: CAPTION_HEIGHT}}>
                                                <p className="truncate text-xs font-medium text-white">{item.title}</p>
                                                <p className="truncate text-xs text-white/50">{item.year ?? "\u00A0"}</p>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="flex items-end justify-center gap-2" style={{height: DOTS_HEIGHT, width: pageWidth}}>
                                {totalPages > 1 && Array.from({length: totalPages}, (_, i) => (
                                    <button
                                        key={i}
                                        type="button"
                                        onClick={() => setPage(i)}
                                        className={`h-2 rounded-full transition-all duration-300 ${i === activePage ? "w-6 bg-primary" : "w-2 bg-white/30 hover:bg-white/50"}`}
                                        aria-label={`Page ${i + 1} of ${totalPages}`}
                                        aria-current={i === activePage}
                                    />
                                ))}
                            </div>
                        </>
                    )}
                </div>

                {/* Up next */}
                <div className="min-w-0 self-end md:col-start-2 md:row-span-2 md:row-start-1">
                    <p className="mb-3 text-sm font-medium text-white/70">Up next</p>
                    <div
                        className={`overflow-hidden rounded-xl border border-white/10 bg-content1/90 shadow-2xl backdrop-blur-md transition-colors ${
                            canAutoplay ? "cursor-pointer hover:border-white/30" : "cursor-default"
                        }`}
                        onClick={canAutoplay ? onPlayNext : undefined}
                    >
                        <div className="flex gap-4 p-4">
                            <div className="relative aspect-video w-[40%] max-w-64 shrink-0 self-start overflow-hidden rounded-lg bg-content3">
                                <img src={`/api/media/${nextEpisode.ratingKey}/thumb`} alt="" className="h-full w-full object-cover"/>
                                <div className="absolute inset-0 flex items-center justify-center bg-black/30">
                                    <Icon icon="mdi:play-circle-outline" width="44" className="text-white/80"/>
                                </div>
                            </div>
                            <div className="min-w-0 flex-1">
                                {nextEpisode.grandparentTitle && <p className="truncate text-sm text-white/50">{nextEpisode.grandparentTitle}</p>}
                                <p className="mt-0.5 line-clamp-2 text-base font-semibold text-white">
                                    S{nextEpisode.parentIndex?.toString().padStart(2, "0")}
                                    E{nextEpisode.index?.toString().padStart(2, "0")}
                                    {" \u2014 "}
                                    {nextEpisode.title}
                                </p>
                                <p className="mt-1 text-sm text-white/50">
                                    {formatDuration(nextEpisode.duration)}
                                    {nextEpisode.contentRating && ` \u00B7 ${nextEpisode.contentRating}`}
                                </p>
                                {nextEpisode.summary && (
                                    <div className="hidden [@media(min-height:720px)]:block">
                                        <p className="mt-2 line-clamp-3 text-sm text-white/70">{nextEpisode.summary}</p>
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="flex items-center gap-3 px-4 pb-4">
                            <button
                                type="button"
                                onClick={e => {
                                    e.stopPropagation();
                                    if (canAutoplay) setUserPaused(p => !p);
                                }}
                                disabled={!canAutoplay}
                                className={`shrink-0 text-primary transition-colors ${canAutoplay ? "hover:text-white" : "cursor-not-allowed opacity-60"}`}
                                aria-label={!canAutoplay ? "Waiting for host" : timerPaused ? "Resume countdown" : "Pause countdown"}
                            >
                                <Icon icon={!canAutoplay ? "mdi:account-clock" : timerPaused ? "mdi:play" : "mdi:pause"} width="20"/>
                            </button>
                            <span className="whitespace-nowrap text-sm font-medium text-white tabular-nums">
                                {!canAutoplay
                                    ? "Waiting for host"
                                    : timerPaused
                                        ? "Autoplay paused"
                                        : `Playing in ${countdown} second${countdown !== 1 ? "s" : ""}`}
                            </span>
                            <div className="ml-1 h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                                <div
                                    className={`h-full rounded-full bg-primary ${timerPaused ? "" : "transition-all duration-1000 ease-linear"}`}
                                    style={{width: `${((COUNTDOWN - countdown) / COUNTDOWN) * 100}%`}}
                                />
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
