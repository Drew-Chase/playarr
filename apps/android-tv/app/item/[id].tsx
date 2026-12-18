// A title's page (details, seasons and episodes) comes with the browse
// screens in a later phase; Home's cards open it already. It is pushed over
// the screen it opened from, without the top bar, and Back pops it.
import {useLocalSearchParams} from "expo-router";
import {ComingLater} from "../../src/Page";

export default function Item() {
    const {title} = useLocalSearchParams<{ title?: string }>();
    return <ComingLater title={title ?? "Details"} icon="mdi:information-outline" text="Title pages aren't on the TV yet. They are on the web and the phone app."/>;
}
