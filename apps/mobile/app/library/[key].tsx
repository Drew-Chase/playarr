// One library, opened from More or a See all on Home.
import {useLocalSearchParams} from "expo-router";
import {useLibraries} from "@playarr/core";
import {LibraryView} from "../../src/LibraryView";

export default function Library() {
    const {key, title} = useLocalSearchParams<{ key: string; title?: string }>();
    const {data, isLoading} = useLibraries();
    const library = data?.find(l => l.key === key);
    return <LibraryView back title={title ?? "Library"} libraries={library ? [library] : []} loading={isLoading}/>;
}
