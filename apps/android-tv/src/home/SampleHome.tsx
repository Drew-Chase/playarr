// Home with made-up titles, for looking around before signing in: the top
// bar, the hero, and rows to move between, so focus memory can be tried on a
// TV or the emulator without a server.
import {useRef} from "react";
import {ScrollView, type ScrollViewInstance} from "react-native";
import {useRouter} from "expo-router";
import {tv} from "@playarr/theme";
import {EpisodeCard, PosterCard, toast} from "@playarr/ui-native";
import {SAMPLE_EPISODES, SAMPLE_MOVIES, type SampleEpisode, type SampleMovie} from "./sample";
import {Hero} from "./Hero";
import {useBarScroll} from "../nav/NavProvider";
import {Row, Rows} from "./Rows";

/** A sample poster; it opens the title's page, pushed over the screen, as a real one does. */
export function SamplePoster({movie}: { movie: SampleMovie }) {
    const router = useRouter();
    return (
        <PosterCard title={movie.title} subtitle={String(movie.year)} progress={movie.progress} watched={movie.watched} width={tv.card.poster}
                    onPress={() => router.push({pathname: "/item/[id]", params: {id: `sample-${movie.id}`, title: movie.title}})}/>
    );
}

const poster = (m: SampleMovie) => <SamplePoster movie={m}/>;

export function SampleHome() {
    const router = useRouter();
    // Android scrolls only until the focused button shows, which leaves the hero cut off at the top
    const scroll = useRef<ScrollViewInstance>(null);
    const toTop = () => scroll.current?.scrollTo({y: 0, animated: true});
    const scrollTo = (y: number) => scroll.current?.scrollTo({y, animated: true});
    // The top bar lies over the hero, and turns solid once the rows scroll under it
    const barScroll = useBarScroll();
    return (
        <ScrollView ref={scroll} className="flex-1 bg-background" showsVerticalScrollIndicator={false} contentContainerStyle={{gap: tv.gap.row}} {...barScroll}>
            <Hero onFocus={toTop} title="The Long Night" chips={["2024", "PG-13", "4K"]} progress={0.42}
                  summary="A lighthouse keeper on a remote island counts the hours until the supply boat that never comes."
                  play={() => toast("Sample titles don't play. Connect to a server to watch.")}
                  more={[{label: "Connect to a server", icon: "mdi:lan-connect", onPress: () => router.navigate("/connect")}]}/>
            <Rows scrollTo={scrollTo}>
                <Row row={{
                    key: "continue", title: "Continue watching", items: SAMPLE_EPISODES, keyOf: e => e.id,
                    renderItem: (e: SampleEpisode) => <EpisodeCard {...e} width={tv.card.landscape} onPress={() => toast(`Play ${e.show}`)}/>,
                }}/>
                <Row row={{key: "recent", title: "Recently added movies", items: SAMPLE_MOVIES, keyOf: m => m.id, renderItem: poster}}/>
                <Row row={{key: "picks", title: "Picked for you", items: [...SAMPLE_MOVIES].reverse(), keyOf: m => m.id, renderItem: poster}}/>
            </Rows>
        </ScrollView>
    );
}
