// Home for someone signed in, from the same data as the phone's Home
// (useHomeData in @playarr/app-native): the featured title, then Continue
// watching and the recent rows. The full ten-foot Home (every row in the
// person's order, Watch together first) comes with the browse screens.
import {useRef} from "react";
import {ScrollView, type ScrollViewInstance, View} from "react-native";
import {useRouter} from "expo-router";
import type {PlexMediaItem} from "@playarr/core";
import {radius, tv} from "@playarr/theme";
import {PosterCard, Skeleton, toast} from "@playarr/ui-native";
import {art, posterOf, progressOf, subtitleOf, useHomeData} from "@playarr/app-native";
import {Hero} from "./Hero";
import {useBarScroll} from "../nav/NavProvider";
import {Row, Rows} from "./Rows";

function Card({item}: { item: PlexMediaItem }) {
    const router = useRouter();
    const episode = item.type === "episode";
    return (
        <PosterCard title={episode ? item.grandparentTitle ?? item.title : item.title}
                    subtitle={episode ? item.title : subtitleOf(item)}
                    detail={episode ? subtitleOf(item) : undefined}
                    image={posterOf(item)} progress={progressOf(item)} width={tv.card.poster}
                    watched={!!item.viewCount && !item.viewOffset}
                    onPress={() => router.push({pathname: "/item/[id]", params: {id: item.ratingKey}})}/>
    );
}

/** The show's name for an episode or a season (a recently added season is titled only "Season 7"). */
const heroTitle = (item: PlexMediaItem) =>
    item.type === "episode" ? item.grandparentTitle ?? item.title : item.type === "season" ? item.parentTitle ?? item.title : item.title;

const rowOf = (key: string, title: string, items: PlexMediaItem[] | undefined) =>
    <Row row={{key, title, items: items ?? [], keyOf: i => i.ratingKey, renderItem: i => <Card item={i}/>}}/>;

export function LiveHome() {
    const router = useRouter();
    // Android scrolls only until the focused button shows, which leaves the hero cut off at the top
    const scroll = useRef<ScrollViewInstance>(null);
    const toTop = () => scroll.current?.scrollTo({y: 0, animated: true});
    const scrollTo = (y: number) => scroll.current?.scrollTo({y, animated: true});
    // The top bar lies over the hero, and turns solid once the rows scroll under it
    const barScroll = useBarScroll();
    const home = useHomeData();
    const top = home.featured[0];
    const loading = !top && (home.recent.isLoading || home.continueWatching.isLoading);
    return (
        <ScrollView ref={scroll} className="flex-1 bg-background" showsVerticalScrollIndicator={false} contentContainerStyle={{gap: tv.gap.row}} {...barScroll}>
            {top ? (
                <Hero onFocus={toTop} title={heroTitle(top)}
                      chips={[top.type === "season" ? top.title : "", top.year ? String(top.year) : "", top.contentRating ?? ""].filter(Boolean)}
                      summary={top.summary} progress={progressOf(top)} image={art(top.art || top.thumb, 1280, 720)}
                      play={() => toast("The player comes in a later phase")}
                      more={[{label: "Details", icon: "mdi:information-outline",
                          onPress: () => router.push({pathname: "/item/[id]", params: {id: top.ratingKey}})}]}/>
            ) : loading ? (
                <View style={{paddingHorizontal: tv.safe.horizontal, paddingTop: tv.nav.top}}><Skeleton width={480} height={240} rounded={radius.large}/></View>
            ) : <View style={{height: tv.nav.top - tv.gap.row}}/>}
            <Rows scrollTo={scrollTo}>
                {rowOf("continue", "Continue watching", home.watching)}
                {rowOf("recent", "Recently added", home.recent.data)}
                {rowOf("aired", "Recently aired", home.aired.data)}
                {rowOf("released", "Recently released movies", home.released.data)}
            </Rows>
        </ScrollView>
    );
}
