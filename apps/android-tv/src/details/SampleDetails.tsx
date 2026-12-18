// A sample title's page, for looking around before signing in: the same
// header, buttons and tabs as a real one, so focus and Back can be tried
// with no server. Nothing here makes a request; Watchlist and Mark watched
// only change what this page shows.
import {useState} from "react";
import {View} from "react-native";
import {useRouter} from "expo-router";
import {tv} from "@playarr/theme";
import {PersonCard, PosterCard, toast} from "@playarr/ui-native";
import {Page} from "../Page";
import {SAMPLE_LIBRARY, SAMPLE_MOVIES} from "../home/sample";
import {comingLater, DetailsHeader, type HeaderAction, LATER, sampleMenu, Shelf, TabStrip, useTvNav} from "../ui";
import {FactCard, FactRow} from "./parts";

const CAST = ["Ada Marsh", "Theo Lind", "Mira Okafor", "Jonas Petrov", "Lena Ruiz", "Sam Achebe"];
const ROLES = ["Captain Hale", "Nell", "Dr. Ives", "The Keeper", "June", "Officer Park"];

const SUMMARY = "A made-up title for looking around before you sign in. Connect to your Playarr server to see your own movies and shows here.";

type TabKey = "cast" | "related" | "details";

export function SampleDetails({id, title}: { id: string; title?: string }) {
    const router = useRouter();
    const nav = useTvNav();
    const key = id.replace(/^sample-/, "");
    const movie = SAMPLE_MOVIES.find(m => m.id === key) ?? SAMPLE_LIBRARY.find(m => m.id === key);
    const name = movie?.title ?? title ?? "Sample title";
    const [onList, setOnList] = useState(false);
    const [watched, setWatched] = useState(!!movie?.watched);
    const [tab, setTab] = useState<TabKey>("cast");
    const progress = watched ? undefined : movie?.progress;
    const play = (fromStart?: boolean) => nav.play({ratingKey: id, title: name}, {fromStart});

    const actions: HeaderAction[] = [
        {key: "play", icon: "mdi:play", label: progress ? "Resume" : "Play", onPress: () => play()},
        ...progress ? [{key: "restart", icon: "mdi:restart", label: "Restart", onPress: () => play(true)}] : [],
    ];
    const icons: HeaderAction[] = [
        {key: "trailer", icon: "mdi:movie-play-outline", label: "Trailer", onPress: () => comingLater(LATER.trailer)},
        {
            key: "watchlist", icon: onList ? "mdi:bookmark-check" : "mdi:bookmark-plus-outline", label: onList ? "On your watchlist" : "Add to watchlist",
            active: onList, onPress: () => {
                setOnList(!onList);
                toast(onList ? "Removed from your watchlist (sample)" : "Added to your watchlist (sample)");
            },
        },
        {key: "party", icon: "mdi:account-group", label: "Watch together", onPress: () => toast("Sign in to your Playarr server to watch together")},
        {
            key: "watched", icon: watched ? "mdi:eye-check" : "mdi:eye-outline", label: watched ? "Watched: mark unwatched" : "Mark watched",
            active: watched, onPress: () => {
                setWatched(!watched);
                toast(watched ? "Marked unwatched (sample)" : "Marked watched (sample)");
            },
        },
        {key: "more", icon: "mdi:dots-vertical", label: "More", onPress: sampleMenu},
    ];
    const related = SAMPLE_MOVIES.filter(m => m.id !== movie?.id);

    return (
        <Page bleed>
            <DetailsHeader title={name} meta={[movie ? String(movie.year) : "", "PG-13", "1 h 48 min", "Drama"].filter(Boolean)}
                           badges={[{label: "Sample", icon: "mdi:flask-outline", color: "warning"}, {label: "1080p", icon: "mdi:high-definition"},
                               ...watched ? [{label: "Watched", icon: "mdi:check", color: "success" as const}] : []]}
                           summary={SUMMARY} progress={progress} progressLabel={progress ? `${Math.round(108 * (1 - progress))} min left` : undefined}
                           actions={actions} icons={icons}/>
            <View style={{gap: 8}}>
                <TabStrip tabs={[{key: "cast", title: "Cast & crew"}, {key: "related", title: "Related"}, {key: "details", title: "Details"}]}
                          selected={tab} onChange={k => setTab(k as TabKey)}/>
                {tab === "cast" ? (
                    <Shelf title="Cast" kind="person" items={CAST} keyOf={n => n}
                           renderItem={n => <PersonCard width={tv.card.person} name={n} role={ROLES[CAST.indexOf(n)]} onPress={() => toast("Sample people have no page")}/>}/>
                ) : tab === "related" ? (
                    <Shelf title="More like this" items={related} keyOf={m => m.id}
                           renderItem={m => (
                               <PosterCard width={tv.card.poster} title={m.title} subtitle={String(m.year)} progress={m.progress} watched={m.watched}
                                           onPress={() => router.push({pathname: "/item/[id]", params: {id: `sample-${m.id}`, title: m.title}})}/>
                           )}/>
                ) : (
                    <FactRow>
                        <FactCard title="About" facts={[{label: "Released", value: movie ? String(movie.year) : undefined}, {label: "Genres", value: "Drama, Mystery"}]}/>
                        <FactCard title="Credits" facts={[{label: "Directed by", value: "Rae Holm"}, {label: "Written by", value: "Ilse Brandt"}]}/>
                        <FactCard title="Media" facts={[{label: "Video", value: "1080p · H264"}, {label: "Audio", value: "English (AAC Stereo)"}]}/>
                    </FactRow>
                )}
            </View>
        </Page>
    );
}
