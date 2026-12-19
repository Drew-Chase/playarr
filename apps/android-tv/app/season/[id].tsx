// A season's page: its episodes as a grid, with the seasons before and
// after. Pushed over the screen it opened from, without the top bar; Back
// pops it. Params: id (the season's rating key), title. With `missing` (a
// season number), a season Plex doesn't have: id is then the show's rating
// key, and the page offers a way to get it.
import {useLocalSearchParams} from "expo-router";
import {MissingSeasonPage, SeasonPage} from "../../src/details";
import {ComingLater} from "../../src/Page";
import {usePreview} from "../../src/preview";

export default function Screen() {
    const {id, title, missing} = useLocalSearchParams<{ id: string; title?: string; missing?: string }>();
    const {previewing} = usePreview();
    // The sample titles have no seasons
    if (previewing) return <ComingLater title={title ?? "Season"} icon="mdi:television" text="Sample titles have no seasons. Connect to a server to see yours."/>;
    if (missing) return <MissingSeasonPage key={`${id}-${missing}`} showKey={id} number={Number(missing)}/>;
    return <SeasonPage id={id}/>;
}
