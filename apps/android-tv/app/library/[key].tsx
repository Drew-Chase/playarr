// A movie or show library: the poster grid with its tabs, sort and filters
// comes with the browse screens in a later phase. Before signing in, a sample
// library shows a grid of sample posters, so moving deep into a page and
// Back to the top bar can be tried.
import {View} from "react-native";
import {useLocalSearchParams} from "expo-router";
import {tv} from "@playarr/theme";
import {useSession} from "@playarr/app-native";
import {ComingLater, Page} from "../../src/Page";
import {SAMPLE_LIBRARY} from "../../src/home/sample";
import {SamplePoster} from "../../src/home/SampleHome";

export default function Library() {
    const {title} = useLocalSearchParams<{ title?: string }>();
    const {state} = useSession();
    if (state.status === "signed-in") return <ComingLater title={title ?? "Library"} icon="mdi:bookshelf"/>;
    return (
        <Page title={title ?? "Library"}>
            <View className="flex-row flex-wrap" style={{paddingHorizontal: tv.safe.horizontal, gap: tv.gap.card, rowGap: tv.gap.row}}>
                {SAMPLE_LIBRARY.map(m => <SamplePoster key={m.id} movie={m}/>)}
            </View>
        </Page>
    );
}
