// Home with made-up titles, for looking around before signing in: the top
// bar, the hero taking turns, and rows to move between, so focus memory,
// the rotation and the Menu key can be tried on a TV or the emulator without
// a server. Nothing here makes a request.
import {type Ref, useEffect, useRef, useState} from "react";
import {type NativeScrollEvent, type NativeSyntheticEvent, ScrollView, type ScrollViewInstance, View} from "react-native";
import {useIsFocused, useRouter} from "expo-router";
import {tv} from "@playarr/theme";
import {EpisodeCard, type FocusableHandle, PosterCard, toast, useModalOpen} from "@playarr/ui-native";
import {SAMPLE_EPISODES, SAMPLE_MOVIES, type SampleEpisode, type SampleMovie} from "./sample";
import {Hero, type HeroSlide, type ScrolledPast, useRotation, useScrolledPast} from "./Hero";
import {useBarScroll, useNavState} from "../nav/NavProvider";
import {sampleMenu} from "../ui";
import {useRemote} from "../tv";
import {DiscoverHeading, Row, Rows, useCardFocus, useMarkCard} from "./Rows";

const menu = sampleMenu;

/** A sample poster; it opens the title's page, pushed over the screen, as a real one does. */
export function SamplePoster({movie, width = tv.card.poster, ref, hasTVPreferredFocus, onFocus}: {
    movie: SampleMovie;
    width?: number;
    ref?: Ref<FocusableHandle>;
    hasTVPreferredFocus?: boolean;
    onFocus?: () => void;
}) {
    const router = useRouter();
    const markCard = useMarkCard();
    return (
        <PosterCard ref={ref} hasTVPreferredFocus={hasTVPreferredFocus} title={movie.title} subtitle={String(movie.year)}
                    progress={movie.progress} watched={movie.watched} width={width} onLongPress={menu}
                    onFocus={() => {
                        markCard();
                        onFocus?.();
                    }}
                    onPress={() => router.push({pathname: "/item/[id]", params: {id: `sample-${movie.id}`, title: movie.title}})}/>
    );
}

function SampleEpisodeCard({episode}: { episode: SampleEpisode }) {
    return <EpisodeCard {...episode} width={tv.card.landscape} onFocus={useMarkCard()} onLongPress={menu}
                        onPress={() => toast("Sample titles don't play. Connect to a server to watch.")}/>;
}

const poster = (m: SampleMovie) => <SamplePoster movie={m}/>;

const SUMMARIES: Record<string, string> = {
    "1": "A lighthouse keeper on a remote island counts the hours until the supply boat that never comes.",
    "4": "Two rival illustrators share a studio, a deadline and one last chance at the city's biggest commission.",
    "5": "A botanist inherits a glasshouse that grows whatever its visitors fear most.",
};

const featured = SAMPLE_MOVIES.filter(m => SUMMARIES[m.id]);

/**
 * The sample hero taking turns. Which title shows lives here, not in
 * SampleHome, so a turn re-renders the hero and not the rows; like the live
 * hero it keeps turning while its buttons have focus and waits while Home is
 * scrolled past it, a modal is open or another screen is in front.
 */
function SampleHero({preferFocus, scrolled, onFocusEnter}: { preferFocus: boolean; scrolled: ScrolledPast; onFocusEnter: () => void }) {
    const router = useRouter();
    const screenFocused = useIsFocused();
    const modalOpen = useModalOpen();
    const [past, setPast] = useState(false);
    useEffect(() => scrolled.subscribe(setPast), [scrolled]);
    const rotation = useRotation(featured.length, past || modalOpen || !screenFocused);
    const movie = featured[rotation.index];
    const slide: HeroSlide = {
        key: movie.id,
        title: movie.title,
        chips: [String(movie.year), "PG-13", "4K"],
        summary: SUMMARIES[movie.id],
        progress: movie.progress,
        progressLabel: movie.progress ? `${Math.round((1 - movie.progress) * 112)} min left` : undefined,
        primary: {id: "primary", label: movie.progress ? "Resume" : "Play", icon: "mdi:play",
            onPress: () => toast("Sample titles don't play. Connect to a server to watch.")},
        actions: [{id: "connect", label: "Connect to a server", icon: "mdi:lan-connect", onPress: () => router.navigate("/connect")}],
    };
    return <Hero slide={slide} rotation={rotation} preferFocus={preferFocus} onFocusEnter={onFocusEnter}/>;
}

export function SampleHome() {
    const screenFocused = useIsFocused();
    const {barFocused} = useNavState();
    // Android scrolls only until the focused button shows, which leaves the hero cut off at the top
    const scroll = useRef<ScrollViewInstance>(null);
    const toTop = () => scroll.current?.scrollTo({y: 0, animated: true});
    const scrollTo = (y: number) => scroll.current?.scrollTo({y, animated: true});
    // The top bar lies over the hero, and turns solid once the rows scroll under it
    const barScroll = useBarScroll();
    const [touched, setTouched] = useState(false);
    // The hero stops taking turns once it is scrolled away
    const scrolled = useScrolledPast();
    const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        barScroll.onScroll(e);
        scrolled.report(e.nativeEvent.contentOffset.y, e.nativeEvent.layoutMeasurement.height);
    };
    const cards = useCardFocus();
    useRemote({menu: () => cards.onCard.current && menu()}, screenFocused && !barFocused);

    return (
        <ScrollView ref={scroll} className="flex-1 bg-background" showsVerticalScrollIndicator={false}
                    scrollEventThrottle={barScroll.scrollEventThrottle} onScroll={onScroll}>
            <View style={{gap: tv.gap.row}} onFocusCapture={() => {
                cards.clear();
                if (!touched) setTouched(true);
            }}>
                <SampleHero preferFocus={!touched} scrolled={scrolled} onFocusEnter={toTop}/>
                <Rows scrollTo={scrollTo} markCard={cards.mark}>
                    <Row row={{
                        key: "continue", title: "Continue Watching", items: SAMPLE_EPISODES, keyOf: e => e.id, kind: "landscape",
                        renderItem: (e: SampleEpisode) => <SampleEpisodeCard episode={e}/>,
                    }}/>
                    <Row row={{key: "recent", title: "Recently Added Movies", items: SAMPLE_MOVIES, keyOf: m => m.id, renderItem: poster}}/>
                    <DiscoverHeading/>
                    <Row row={{key: "picks", title: "Trending Movies", items: [...SAMPLE_MOVIES].reverse(), keyOf: m => m.id, renderItem: poster}}/>
                </Rows>
            </View>
        </ScrollView>
    );
}
