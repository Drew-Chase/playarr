// Search before signing in, over the sample titles: the same keyboard,
// field and rows, so typing and moving between them can be tried with no
// server. Nothing typed shows the sample movies as what's popular.
import {useMemo, useState} from "react";
import {tv} from "@playarr/theme";
import {EpisodeCard, toast} from "@playarr/ui-native";
import {useDebounced} from "@playarr/app-native";
import {Empty} from "../Page";
import {SAMPLE_EPISODES, SAMPLE_MOVIES, type SampleEpisode, type SampleMovie} from "../home/sample";
import {SamplePoster} from "../home/SampleHome";
import {ShelfSection} from "./Pane";
import {SearchLayout} from "./SearchLayout";

const movieKey = (m: SampleMovie) => m.id;
const episodeKey = (e: SampleEpisode) => e.id;
const poster = (m: SampleMovie) => <SamplePoster movie={m}/>;
const episode = (e: SampleEpisode) => <EpisodeCard {...e} width={tv.card.landscape} onPress={() => toast(`Play ${e.show}`)}/>;

export function SampleSearch() {
    const [text, setText] = useState("");
    const query = useDebounced(text.trim().toLowerCase());
    const searching = query.length >= 2;
    const movies = useMemo(() => SAMPLE_MOVIES.filter(m => m.title.toLowerCase().includes(query)), [query]);
    const episodes = useMemo(() => SAMPLE_EPISODES.filter(e => `${e.show} ${e.title}`.toLowerCase().includes(query)), [query]);
    return (
        <SearchLayout text={text} onText={setText} placeholder="Try “night” or “glass”">
            {!searching ? (
                <ShelfSection title="Popular right now" items={SAMPLE_MOVIES} keyOf={movieKey} renderItem={poster}/>
            ) : (
                <>
                    <ShelfSection title="Movies" items={movies} keyOf={movieKey} renderItem={poster}/>
                    <ShelfSection title="Episodes" kind="landscape" items={episodes} keyOf={episodeKey} renderItem={episode}/>
                    {!movies.length && !episodes.length ? (
                        <Empty icon="mdi:magnify" title={`Nothing found for "${text.trim()}"`} text="These are sample titles. Connect to a server to search your own."/>
                    ) : null}
                </>
            )}
        </SearchLayout>
    );
}
