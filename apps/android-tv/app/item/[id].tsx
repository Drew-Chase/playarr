// A Plex title's page: a movie, a show or an episode (seasons open their own
// page). Pushed over the screen it opened from, without the top bar; Back
// pops it. Params: id (the rating key), title. Before signing in, the
// sample titles open a sample page that makes no request.
import {useLocalSearchParams} from "expo-router";
import {PlexDetails, SampleDetails} from "../../src/details";
import {usePreview} from "../../src/preview";

export default function Item() {
    const {id, title} = useLocalSearchParams<{ id: string; title?: string }>();
    const {previewing} = usePreview();
    if (previewing || id.startsWith("sample-")) return <SampleDetails id={id} title={title}/>;
    return <PlexDetails key={id} id={id}/>;
}
