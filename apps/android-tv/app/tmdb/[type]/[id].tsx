// A title not in Plex (from TMDB), where it can be requested; it becomes the
// Plex page once Plex has it. Pushed over the screen it opened from, without
// the top bar; Back pops it. Params: type (movie or tv), id (TMDB id), title.
import {useLocalSearchParams} from "expo-router";
import {TmdbDetails} from "../../../src/details";
import {ComingLater} from "../../../src/Page";
import {usePreview} from "../../../src/preview";

export default function Screen() {
    const {type, id, title} = useLocalSearchParams<{ type: "movie" | "tv"; id: string; title?: string }>();
    const {previewing} = usePreview();
    if (previewing) return <ComingLater title={title ?? "Details"} icon="mdi:information-outline" text="Titles from TMDB need a server. Connect to one to see them."/>;
    return <TmdbDetails key={`${type}-${id}`} type={type === "tv" ? "tv" : "movie"} id={id}/>;
}
