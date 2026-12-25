// The TV player: the video full screen with Playarr's own remote controls
// over @playarr/player-native, which does the playing as on the phone: the
// file as it is when the TV can play it (its video alone when only the audio
// or container is the problem, so DTS and TrueHD are converted by the
// server), Plex's transcode when it can't, when the file is taller than this
// TV's limit, or when a lower quality is picked; it resumes, tells Plex how
// far you got, skips intros, counts down to what's next and follows the queue.
// Before a movie that starts from the beginning it plays cinema trailers
// first when This TV › Playback asks for them (src/player/CinemaPreroll.tsx).
// Chapters, when the file has them, are a panel of their own.
//
// The remote: the controls stay hidden until a key is pressed and hide again
// 5 s after the last one while playing. With them hidden, Left and Right
// seek 10 s (faster while held) and show the scrubber, OK pauses or plays and
// shows them, Up and Down show them. Media keys work at any time. Once the
// end credits roll (with something next) the credits screen takes over
// (src/player/Credits.tsx): the video shrinks to the top left, the controls
// stay away and the arrows and OK are its own. Back closes a panel (the
// panels do that themselves), then the credits screen, then the controls,
// then leaves the player; Plex hears where you stopped.
//
// Pushed over the screen it opened from, without the top bar. Params: id
// (the rating key), title, start (ms; "0" to start over), v (a version's
// media id). Another title or version replaces it, so Back still leaves;
// the details page of what was playing, right under it, moves along to the
// new title (src/player/followDetails.ts), so Back lands on what was just
// watched. In a watch party the player follows the room (usePlayback's party
// link, as on the phone); Watch together starts a party or shows it, with its
// invite and who is watching, and the controls show whether this TV is in sync.
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, Animated, View} from "react-native";
import {useIsFocused, useLocalSearchParams, useRouter} from "expo-router";
import {useVideoPlayer, VideoView} from "expo-video";
import {activateKeepAwakeAsync, deactivateKeepAwake} from "expo-keep-awake";
import * as SecureStore from "expo-secure-store";
import {findVersion, type PlexMediaItem} from "@playarr/core";
import {
    capQuality, deviceProfile, FALLBACK_QUALITY, type MaxHeight, originalNote, type PlayTarget, QUALITIES, type Quality, qualityHeight, usePlayback,
} from "@playarr/player-native";
import {colors} from "@playarr/theme";
import {Button, Dialog, toast, useModalOpen} from "@playarr/ui-native";
import {
    loadPlaybackPrefs, loadPlayerPrefs, playbackPrefsLoaded, playerPrefsLoaded, savePlaybackPrefs, savePlayerPrefs, useCan, useCinema, useParty, usePlaybackPrefs,
    usePlayerPrefs, useQueue, useSession, useUser,
} from "@playarr/app-native";
import {ComingLater} from "../../src/Page";
import {PartyPanel, StartPanel} from "../../src/party";
import {useItemMenu} from "../../src/menu";
import {useFollowDetails} from "../../src/player/followDetails";
import {useBackHandler, useRemote} from "../../src/tv";
import {CinemaPreroll} from "../../src/player/CinemaPreroll";
import {Controls} from "../../src/player/Controls";
import {PausedMark, SkipButton} from "../../src/player/Overlays";
import {Credits, CreditsBackdrop, useCreditsFrame} from "../../src/player/Credits";
import {ChaptersPanel, EpisodesPanel, type Fit, FIT_KEY, FITS, FitPanel, type PanelKind, QualityPanel, SpeedPanel, TracksPanel, UpNextPanel} from "../../src/player/Panels";
import {Scrubber} from "../../src/player/Scrubber";
import {STEP_S, useScrub} from "../../src/player/useScrub";

/** How long the controls stay up after the last key while playing. */
const HIDE_MS = 5_000;
/** The player's own keep-awake, so it never ends another screen's. */
const AWAKE_TAG = "playarr-player";
/**
 * The Play/Pause key also reaches expo-video's media session (media3), which
 * toggles the player itself, about 300 ms after the key went down (it waits
 * to see whether a second press makes a double press). The screen hears the
 * key as it comes up, so toggling there too undid it. A change of playing
 * from SESSION_BEFORE_MS before the key came up (a held key included) until
 * SESSION_CHECK_MS after was the session's; with none, the screen toggles.
 */
const SESSION_BEFORE_MS = 1_000;
const SESSION_CHECK_MS = 700;
/** How long after a panel closes a Back is still taken as meant for it (ms). */
const PANEL_SETTLE_MS = 400;

/** `panel: "party"` opens the party panel at once: the player starting a party opens itself again inside it. */
type Params = { id: string; title?: string; start?: string; v?: string; panel?: string };

// Read the playback options as the app starts (routes load with it), so
// opening the player never waits on storage
void loadPlaybackPrefs();
void loadPlayerPrefs();

export default function PlayerRoute() {
    const {id, title, start, v, panel} = useLocalSearchParams<Params>();
    const router = useRouter();
    const {state} = useSession();
    // The TV's height limit decides how a title plays: read it before starting
    // (read already, as a rule, so the player starts at once)
    // (and whether trailers play first)
    const [prefsReady, setPrefsReady] = useState(() => playbackPrefsLoaded() && playerPrefsLoaded());
    useEffect(() => {
        if (!prefsReady) void Promise.allSettled([loadPlaybackPrefs(), loadPlayerPrefs()]).finally(() => setPrefsReady(true));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (state.status !== "signed-in" || id.startsWith("sample-")) {
        return (
            <ComingLater title={title ?? "Player"} icon="mdi:play-circle-outline"
                         text="Sign in to your Playarr server to play this. The titles here are samples to look around with.">
                <Button color="primary" icon="mdi:arrow-left" hasTVPreferredFocus onPress={() => router.back()}>Back</Button>
            </ComingLater>
        );
    }
    if (!prefsReady) return <View style={{flex: 1, backgroundColor: "black"}}/>;
    return <Cinema key={id} id={id} start={start} v={v} server={state.server.url} partyPanel={panel === "party"}/>;
}

/**
 * Cinema trailers first when the viewer's setting asks for them (This TV ›
 * Playback): before a movie that starts from the beginning, outside a watch
 * party, once per title opened (useCinema in @playarr/app-native, as the
 * web's player page). Then, or at once, the movie.
 */
function Cinema({id, start, v, server, partyPanel}: { id: string; start?: string; v?: string; server: string; partyPanel?: boolean }) {
    const router = useRouter();
    const party = useParty();
    const cinema = useCinema(id, start, !!party.room || !!partyPanel);
    if (cinema.hold) {
        return cinema.items
            ? <CinemaPreroll items={cinema.items} server={server} onDone={cinema.finish} onExit={() => router.back()}/>
            : (
                <View style={{flex: 1, backgroundColor: "black"}} className="items-center justify-center">
                    <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
                </View>
            );
    }
    // A new title, version or start point is a new player
    return <TvPlayer key={`${id}:${v ?? ""}:${start ?? ""}`} id={id} start={start} v={v} server={server} partyPanel={partyPanel}/>;
}

function TvPlayer({id, start, v, server, partyPanel}: { id: string; start?: string; v?: string; server: string; partyPanel?: boolean }) {
    const router = useRouter();
    const isFocused = useIsFocused();
    const user = useUser();
    const can = useCan();
    const queue = useQueue();
    const party = useParty();
    const prefs = usePlaybackPrefs();
    const playerPrefs = usePlayerPrefs();

    const player = useVideoPlayer(null);

    const menu = useItemMenu();
    const followDetails = useFollowDetails(id);
    const open = useCallback((t: PlayTarget) => {
        followDetails(t.id);
        router.replace({
            pathname: "/player/[id]",
            params: {
                id: t.id,
                ...(t.startMs != null ? {start: String(t.startMs)} : {}),
                ...(t.version ? {v: String(t.version)} : {}),
            },
        });
    }, [router, followDetails]);
    const finish = useCallback(() => router.back(), [router]);
    const startQuality = useCallback(() => loadPlaybackPrefs().then(p => p.quality), []);
    // The TV profile: what Android TV decodes (Dolby audio included), with this TV's height limit
    const profile = useMemo(() => ({...deviceProfile(), maxHeight: prefs.maxHeight}), [prefs.maxHeight]);

    const playback = usePlayback(player, {
        id, versionParam: v, startMs: start != null ? Number(start) : undefined, server,
        user: {id: user.id, isGuest: !!user.isGuest}, quality: startQuality, autoNext: prefs.autoNext,
        party, queue, profile, open, finish,
    });
    const {item, info, failed, loading, isPlaying, neighbours: {next, previous, fromQueue}} = playback;

    // The screen stays on while the video plays; paused, the TV may dim as usual
    useEffect(() => {
        if (!isPlaying) return;
        void activateKeepAwakeAsync(AWAKE_TAG).catch(() => undefined);
        return () => void deactivateKeepAwake(AWAKE_TAG).catch(() => undefined);
    }, [isPlaying]);

    const [fit, setFit] = useState<Fit>("contain");
    useEffect(() => {
        SecureStore.getItemAsync(FIT_KEY).then(f => FITS.some(x => x.key === f) && setFit(f as Fit)).catch(() => undefined);
    }, []);
    const pickFit = (f: Fit) => {
        setFit(f);
        setPanel(null);
        void SecureStore.setItemAsync(FIT_KEY, f).catch(() => undefined);
    };

    // The controls, and which of them takes focus as they appear
    const [shown, setShown] = useState(false);
    const [initialFocus, setInitialFocus] = useState<"play" | "scrubber" | null>("play");
    const focusLanded = useCallback(() => setInitialFocus(null), []);
    const [panel, setPanel] = useState<PanelKind | null>(partyPanel ? "party" : null);
    const [nudge, setNudge] = useState(0);
    // When the last panel closed, for Back pressed as it goes
    const panelClosed = useRef(0);
    const hadPanel = useRef(false);
    useEffect(() => {
        if (hadPanel.current && !panel) panelClosed.current = Date.now();
        hadPanel.current = !!panel;
    }, [panel]);
    // The party ending (or this TV leaving it) closes its panel rather than turning it into Start
    const inRoom = !!party.room;
    const hadRoom = useRef(inRoom);
    useEffect(() => {
        if (hadRoom.current && !inRoom) setPanel(p => (p === "party" ? null : p));
        hadRoom.current = inRoom;
    }, [inRoom]);
    const keepShown = () => setNudge(n => n + 1);
    const show = (focus: "play" | "scrubber") => {
        // The credits screen keeps them away
        if (nextShownRef.current) return;
        // Already up, focus stays where the viewer put it
        if (!shown) {
            setInitialFocus(focus);
            setShown(true);
        }
        keepShown();
    };

    const scrub = useScrub(playback.position, playback.length, playback.seekTo);
    const scrubFocused = useRef(false);
    const onScrubberFocus = useCallback((focused: boolean) => {
        scrubFocused.current = focused;
        if (focused) setInitialFocus(null);
    }, []);
    // OK on the bar plays from the target while seeking, else pauses or plays
    const toggleRef = useRef(playback.toggle);
    toggleRef.current = playback.toggle;
    const {target: scrubTarget, commit: scrubCommit} = scrub;
    const onScrubberPress = useCallback(() => {
        if (scrubTarget.get() != null) scrubCommit();
        else toggleRef.current();
    }, [scrubTarget, scrubCommit]);

    // Skip intro and the credits screen have focus while they show: OK is theirs then
    const [skipShown, setSkipShown] = useState(false);
    const [nextShown, setNextShown] = useState(false);
    // A watch party member: the host moves the room on, so Next and Previous are not theirs
    const member = playback.sync.inParty && !playback.sync.isHost;
    const overlay = skipShown || nextShown;
    const nextShownRef = useRef(nextShown);
    nextShownRef.current = nextShown;
    // The credits screen shrinks the video and hides the controls (and a seek in progress)
    const creditsFrame = useCreditsFrame(nextShown);
    const cancelScrub = scrub.cancel;
    useEffect(() => {
        if (!nextShown) return;
        cancelScrub();
        setShown(false);
    }, [nextShown, cancelScrub]);
    // They take focus while nothing else has it: with the controls up or a
    // panel open, focus stays where the viewer put it, and moves to them as
    // the controls hide
    // The item menu (or one of its dialogs) open over the player counts as a
    // panel: the controls stay, so focus comes back to More, and Up next waits
    const modalOpen = useModalOpen();
    const overlayFocus = !shown && !panel && !failed && !modalOpen;

    useEffect(() => {
        if (!shown || !isPlaying || panel || scrub.seeking || failed || modalOpen) return;
        const timer = setTimeout(() => setShown(false), HIDE_MS);
        return () => clearTimeout(timer);
    }, [shown, isPlaying, panel, scrub.seeking, failed, modalOpen, nudge]);

    // When the player last started or stopped playing, for the Play/Pause key
    const playingChanged = useRef(0);
    // The key's wait for the session, cleared as the player goes: touching a released player throws
    const pendingToggles = useRef(new Set<ReturnType<typeof setTimeout>>());
    useEffect(() => {
        const sub = player.addListener("playingChange", () => {
            playingChanged.current = Date.now();
        });
        return () => {
            sub.remove();
            pendingToggles.current.forEach(clearTimeout);
            pendingToggles.current.clear();
        };
    }, [player]);
    const playRef = useRef(playback);
    playRef.current = playback;
    const playPauseKey = () => {
        const pressed = Date.now();
        show("play");
        const timer = setTimeout(() => {
            pendingToggles.current.delete(timer);
            const p = playRef.current;
            if (playingChanged.current >= pressed - SESSION_BEFORE_MS) {
                // The media session toggled it: say so to a watch party (playing
                // again or pausing again changes nothing here)
                if (p.sync.inParty) {
                    if (player.playing) p.play();
                    else p.pause();
                }
            } else p.toggle();
        }, SESSION_CHECK_MS);
        pendingToggles.current.add(timer);
    };

    const seekKey = (dir: -1 | 1, held: boolean) => {
        if (!shown) show("scrubber");
        else {
            keepShown();
            // With the controls up, Left and Right move focus, except on the scrubber
            if (!scrubFocused.current) return;
        }
        if (held) scrub.hold(dir);
        else scrub.nudge(dir);
    };

    // While the credits screen shows, the arrows and OK move focus and press there: only the media keys are the player's
    const mediaKeys = {
        playPause: playPauseKey,
        play: () => playback.play(),
        pause: () => playback.pause(),
        next: () => next && !member && playback.playNext(),
        previous: () => previous && !member && playback.playPrevious(),
        // Rewind seeks back without the controls: before the credits, the video is full screen again
        rewind: () => scrub.nudge(-1, STEP_S),
    };
    // A panel, dialog or screen that opens while Left or Right is held takes the
    // keys, so letting go is never heard here: the hold ends as it opens
    const keysAway = !isFocused || !!panel || !!failed || modalOpen;
    const releaseScrub = scrub.release;
    useEffect(() => {
        if (keysAway) releaseScrub();
    }, [keysAway, releaseScrub]);
    useRemote(nextShown ? mediaKeys : {
        left: () => seekKey(-1, false),
        right: () => seekKey(1, false),
        longLeft: () => seekKey(-1, true),
        longRight: () => seekKey(1, true),
        longLeftEnd: scrub.release,
        longRightEnd: scrub.release,
        up: () => show("play"),
        down: () => show("play"),
        select: () => {
            if (shown) {
                // The focused button (or the scrubber's commit) has it
                keepShown();
                return;
            }
            if (overlay) return;
            playback.toggle();
            show("play");
        },
        playPause: playPauseKey,
        play: () => {
            playback.play();
            show("play");
        },
        pause: () => {
            playback.pause();
            show("play");
        },
        rewind: () => {
            if (!shown) show("scrubber");
            else keepShown();
            scrub.nudge(-1, STEP_S);
        },
        fastForward: () => {
            if (!shown) show("scrubber");
            else keepShown();
            scrub.nudge(1, STEP_S);
        },
        next: () => next && !member && playback.playNext(),
        previous: () => previous && !member && playback.playPrevious(),
        menu: () => show("play"),
        info: () => show("play"),
    }, isFocused && !panel && !failed, {underModals: false});

    // Back: the panels and the error dialog close themselves; the credits
    // screen's own handler runs first while it shows; then the controls (and a
    // seek in progress) go; then the player is left
    useBackHandler(() => {
        // A panel that is still opening hasn't the keys yet: Back closes it, not the controls
        if (panel) {
            setPanel(null);
            return true;
        }
        // Nor has one just closed given them back: a quick second Back was meant for it too
        if (Date.now() - panelClosed.current < PANEL_SETTLE_MS) return true;
        if (!shown) return false;
        scrub.cancel();
        setShown(false);
        return true;
    }, isFocused);

    const pickAudio = (streamId: number) => {
        setPanel(null);
        playback.pickAudio(streamId).catch(() => toast.error("Couldn't change the audio"));
    };
    const pickSubtitle = (streamId: number | null) => {
        setPanel(null);
        playback.pickSubtitle(streamId).catch(() => toast.error("Couldn't change the subtitles"));
    };
    const pickSpeed = (s: number) => {
        setPanel(null);
        if (!playback.setSpeed(s)) toast("The speed follows the watch party");
    };
    const pickQuality = (q: Quality) => {
        setPanel(null);
        playback.pickQuality(q);
    };
    const media = item ? findVersion(item, playback.version) : undefined;
    // A party started from here: the player's sync only follows a room it
    // was opened in (it tells the room it is ready as the stream loads), so it
    // opens itself again in the party, from where it is, on this version,
    // with the party panel up for the invite
    const startedParty = () => router.replace({
        pathname: "/player/[id]",
        params: {id, start: String(Math.floor(playback.position() * 1000)), ...(media?.id ? {v: String(media.id)} : {}), panel: "party"},
    });
    // A lower limit takes effect at once when what plays is taller
    const pickMaxHeight = (h: MaxHeight) => {
        setPanel(null);
        savePlaybackPrefs({maxHeight: h});
        if (!h) return;
        const q = playback.quality;
        const to = q === "original"
            ? media && media.height > h ? capQuality(FALLBACK_QUALITY, h) : null
            : (qualityHeight(q) ?? 0) > h ? capQuality(q, h) : null;
        if (to) {
            playback.pickQuality(to);
            toast(`This TV plays up to ${QUALITIES.find(x => x.key === to)?.title ?? to} now`);
        }
    };
    const playFromList = (it: PlexMediaItem) => {
        setPanel(null);
        if (it.ratingKey === next?.ratingKey) playback.playNext();
        else if (it.ratingKey === previous?.ratingKey) playback.playPrevious();
        else open({id: it.ratingKey});
    };

    // What plays now: a new quality's stream isn't here yet while it loads
    const streamQuality = playback.infoQuality;
    const note = info?.type === "hls"
        ? streamQuality && streamQuality !== "original"
            ? `Converting to ${QUALITIES.find(q => q.key === streamQuality)?.title ?? streamQuality}`
            : "Converting the video"
        : info?.type === "directstream" ? "Converting the audio" : null;

    return (
        <View style={{flex: 1, backgroundColor: "black"}}>
            {creditsFrame.backdrop ? <CreditsBackdrop item={item} progress={creditsFrame.progress} rect={creditsFrame.rect}/> : null}
            {/* Laid out, not transformed, as the credits shrink it: the SurfaceView it draws into doesn't follow transforms */}
            <Animated.View style={creditsFrame.style}>
                <VideoView player={player} style={{flex: 1}} nativeControls={false} contentFit={creditsFrame.backdrop ? "contain" : fit} fullscreenOptions={{enable: false}}/>
            </Animated.View>

            {/* With nothing on screen to focus, Android hands the keys to no
                view and the remote handlers never hear them: this empty view
                holds focus while the controls, panels and overlays are away */}
            {!shown && !panel && !overlay && !failed ? (
                <View focusable hasTVPreferredFocus className="absolute inset-0" accessibilityLabel="Video"/>
            ) : null}

            {/* Never over the credits screen, not even for the render before they hide */}
            {shown && !failed && !nextShown ? (
                <Controls item={item} note={note} isPlaying={isPlaying} loading={loading} initialFocus={initialFocus} onInitialFocus={focusLanded}
                          hasEpisodes={item?.type === "episode" && !!item.parentRatingKey}
                          hasUpNext={!!next || !!previous || queue.queue.length > 0}
                          hasChapters={(item?.Chapter?.length ?? 0) > 1}
                          hasTracks={!!info}
                          onToggle={() => {
                              playback.toggle();
                              keepShown();
                          }}
                          onJump={s => {
                              // Through the seek target, so quick presses add up into one jump (and one report to Plex)
                              scrub.nudge(s < 0 ? -1 : 1, Math.abs(s));
                              keepShown();
                          }}
                          onPanel={setPanel}
                          onParty={() => setPanel("party")}
                          onMore={item ? () => menu.item(item, {inPlayer: true}) : undefined}
                          party={playback.sync.inParty ? {people: playback.sync.people, state: party.connected ? playback.sync.syncState : "disconnected"} : undefined}
                          scrubber={
                              <Scrubber player={player} id={id} version={playback.version} duration={playback.duration}
                                        segments={playback.segments} credits={playback.credits} target={scrub.target}
                                        loading={loading} now={playback.position}
                                        onPress={onScrubberPress} onFocusChange={onScrubberFocus}
                                        hasTVPreferredFocus={initialFocus === "scrubber"}/>
                          }/>
            ) : null}

            {loading && !shown && !failed ? (
                <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
                    <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
                </View>
            ) : null}
            {!loading && !shown && !isPlaying && !failed && !nextShown ? <PausedMark/> : null}

            <SkipButton player={player} segments={playback.segments} raised={shown} takeFocus={overlayFocus} onSeek={playback.seekTo}
                        autoSkip={{intro: prefs.autoSkipIntro, recap: playerPrefs.autoSkipRecap}} onShown={setSkipShown}
                        onAutoSkip={(kind, on) => (kind === "intro" ? savePlaybackPrefs({autoSkipIntro: on}) : savePlayerPrefs({autoSkipRecap: on}))}/>

            <Credits player={player} item={item} credits={playback.credits} next={next} autoplay={playback.autoplayNext}
                     waitingForHost={playback.sync.inParty && !playback.sync.isHost} rect={creditsFrame.rect}
                     paused={!!panel || scrub.seeking || modalOpen} takeFocus={overlayFocus} onPlay={playback.playNext} onShown={setNextShown}/>

            {panel === "episodes" && item ? (
                <EpisodesPanel item={item} onClose={() => setPanel(null)} onPick={e => {
                    setPanel(null);
                    open({id: e.ratingKey});
                }}/>
            ) : null}
            {panel === "next" ? (
                <UpNextPanel next={next} previous={previous} fromQueue={fromQueue} queue={queue.queue} index={queue.index}
                             onPlay={playFromList} onRemove={queue.remove} onClose={() => setPanel(null)}
                             onClear={() => {
                                 queue.clear();
                                 setPanel(null);
                             }}/>
            ) : null}
            {panel === "tracks" ? (
                <TracksPanel streams={playback.streams} onAudio={pickAudio} onSubtitle={pickSubtitle} onClose={() => setPanel(null)}
                             onAddSubtitles={can("subtitles.add") && item ? () => {
                                 setPanel(null);
                                 menu.dialog(item, "subtitles", {inPlayer: true});
                             } : undefined}/>
            ) : null}
            {panel === "quality" ? (
                <QualityPanel versions={item?.Media ?? []} versionId={Number(media?.id ?? 0)}
                              onVersion={mediaId => {
                                  setPanel(null);
                                  playback.pickVersion(mediaId);
                              }}
                              quality={playback.quality} qualities={playback.qualities} originalNote={originalNote(media)} onQuality={pickQuality}
                              maxHeight={prefs.maxHeight} onMaxHeight={pickMaxHeight} onClose={() => setPanel(null)}/>
            ) : null}
            {panel === "chapters" && item?.Chapter ? (
                <ChaptersPanel chapters={item.Chapter} now={playback.position()} onClose={() => setPanel(null)}
                               onPick={seconds => {
                                   setPanel(null);
                                   playback.seekTo(seconds);
                               }}/>
            ) : null}
            {panel === "speed" ? <SpeedPanel speed={playback.speed} onSpeed={pickSpeed} onClose={() => setPanel(null)}/> : null}
            {panel === "party" ? party.room
                ? <PartyPanel isOpen syncState={playback.sync.syncState} onClose={() => setPanel(null)}/>
                // Started here, the panel stays open as the party's, with its invite
                : <StartPanel isOpen animated={false} note="Everyone who joins watches this with you, in step." onClose={() => setPanel(null)} onStarted={startedParty}/>
                : null}
            {panel === "fit" ? <FitPanel fit={fit} onFit={pickFit} onClose={() => setPanel(null)}/> : null}

            <Dialog isOpen={!!failed} onClose={() => router.back()} title="Can't play this" message={failed}
                    actions={[
                        {label: "Back", icon: "mdi:arrow-left", onPress: () => router.back()},
                        // The file as it is failed: Plex can convert it instead
                        ...(playback.quality === "original" && item
                            ? [{label: "Convert it", icon: "mdi:swap-horizontal", onPress: () => playback.pickQuality(capQuality(FALLBACK_QUALITY, prefs.maxHeight))}]
                            : []),
                        {label: "Try again", icon: "mdi:refresh", primary: true, onPress: playback.retry},
                    ]}/>
        </View>
    );
}
