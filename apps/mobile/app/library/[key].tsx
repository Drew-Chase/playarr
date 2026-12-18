// One library, opened from More or a See all on Home. Any other parameters
// are a view in the web's query string form (type, watch, f, any, sort), so
// playarr://library/1?watch=unwatched&f=genre%3D12 opens it filtered.
import {useLocalSearchParams} from "expo-router";
import {useLibraries} from "@playarr/core";
import {LibraryView} from "../../src/LibraryView";

const VIEW_KEYS = ["type", "watch", "f", "any", "sort"];

export default function Library() {
    const params = useLocalSearchParams<{ key: string; title?: string }>();
    const {key, title} = params;
    const {data, isLoading} = useLibraries();
    const library = data?.find(l => l.key === key);
    const query = VIEW_KEYS.flatMap(k => {
        const v = (params as Record<string, string | string[] | undefined>)[k];
        return (Array.isArray(v) ? v : v != null ? [v] : []).map(x => `${k}=${encodeURIComponent(x)}`);
    }).join("&");
    return <LibraryView back title={title ?? "Library"} libraries={library ? [library] : []} loading={isLoading} query={query || undefined} queryKey={key}/>;
}
