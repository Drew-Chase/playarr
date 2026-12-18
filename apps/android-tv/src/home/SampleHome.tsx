// Home with made-up titles, for looking around before signing in: the rail,
// the hero, and rows to move between, so focus memory can be tried on a TV
// or the emulator without a server.
import {useRef} from "react";
import {ScrollView, type ScrollViewInstance} from "react-native";
import {useRouter} from "expo-router";
import {tv} from "@playarr/theme";
import {EpisodeCard, PosterCard, toast} from "@playarr/ui-native";
import {Hero} from "./Hero";
import {Row, Rows} from "./Rows";

const MOVIES = [
    {id: "1", title: "The Long Night", year: 2024, progress: 0.42},
    {id: "2", title: "Harbor Lights", year: 2021, watched: true},
    {id: "3", title: "Northbound", year: 2019},
    {id: "4", title: "Paper Moons", year: 2023, progress: 0.8},
    {id: "5", title: "Glass Garden", year: 2022},
    {id: "6", title: "Quiet Hours", year: 2020},
    {id: "7", title: "Saltwater", year: 2018},
    {id: "8", title: "Second Light", year: 2017},
];
const EPISODES = [
    {id: "e1", show: "Quiet Coast", season: 1, episode: 2, title: "Low Tide", progress: 0.3},
    {id: "e2", show: "Signal Fire", season: 3, episode: 7, title: "Embers", progress: 0.65},
    {id: "e3", show: "The Orchard", season: 2, episode: 1, title: "Planting"},
    {id: "e4", show: "Night Shift", season: 1, episode: 9, title: "Overtime", progress: 0.1},
    {id: "e5", show: "Far Field", season: 4, episode: 3, title: "Fences"},
];
type Movie = typeof MOVIES[number];
type Episode = typeof EPISODES[number];

const poster = (m: Movie) => (
    <PosterCard title={m.title} subtitle={String(m.year)} progress={m.progress} watched={m.watched} width={tv.card.poster}
                onPress={() => toast(m.title)}/>
);

export function SampleHome() {
    const router = useRouter();
    // Android scrolls only until the focused button shows, which leaves the hero cut off at the top
    const scroll = useRef<ScrollViewInstance>(null);
    const toTop = () => scroll.current?.scrollTo({y: 0, animated: true});
    return (
        <ScrollView ref={scroll} className="flex-1 bg-background" contentContainerStyle={{gap: tv.gap.row}}>
            <Hero onFocus={toTop} title="The Long Night" chips={["2024", "PG-13", "4K"]} progress={0.42}
                  summary="A lighthouse keeper on a remote island counts the hours until the supply boat that never comes."
                  play={() => toast("Sample titles don't play. Connect to a server to watch.")}
                  more={[{label: "Connect to a server", icon: "mdi:lan-connect", onPress: () => router.navigate("/connect")}]}/>
            <Rows>
                <Row row={{
                    key: "continue", title: "Continue watching", items: EPISODES, keyOf: e => e.id,
                    renderItem: (e: Episode) => <EpisodeCard {...e} width={tv.card.landscape} onPress={() => toast(`Play ${e.show}`)}/>,
                }}/>
                <Row row={{key: "recent", title: "Recently added movies", items: MOVIES, keyOf: m => m.id, renderItem: poster}}/>
                <Row row={{key: "picks", title: "Picked for you", items: [...MOVIES].reverse(), keyOf: m => m.id, renderItem: poster}}/>
            </Rows>
        </ScrollView>
    );
}
