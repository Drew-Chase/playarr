// A movie or show library: the poster grid with its tabs, sort and filters
// comes with the browse screens in a later phase.
import {useLocalSearchParams} from "expo-router";
import {ComingLater} from "../../src/Page";

export default function Library() {
    const {title} = useLocalSearchParams<{ title?: string }>();
    return <ComingLater title={title ?? "Library"} icon="mdi:bookshelf"/>;
}
