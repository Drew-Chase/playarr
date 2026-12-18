// A season's page: its episodes as a numbered list, with the seasons before
// and after. Pushed over the screen it opened from, without the top bar;
// Back pops it. Params: id (the season's rating key), title.
import {useLocalSearchParams} from "expo-router";
import {SeasonPage} from "../../src/details";
import {ComingLater} from "../../src/Page";
import {usePreview} from "../../src/preview";

export default function Screen() {
    const {id, title} = useLocalSearchParams<{ id: string; title?: string }>();
    const {previewing} = usePreview();
    // The sample titles have no seasons
    if (previewing) return <ComingLater title={title ?? "Season"} icon="mdi:television" text="Sample titles have no seasons. Connect to a server to see yours."/>;
    return <SeasonPage id={id}/>;
}
