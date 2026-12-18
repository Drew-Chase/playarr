// The Server area and Settings on the TV: the two-pane hub (src/server/Hub.tsx).
// The account menu's Server entry opens it on the first section the person
// may open; ?section=<key> opens another (the dashboard button: now-playing,
// with ?open= changing on every press so it switches even when that section
// was the one asked for last).
import {useLocalSearchParams} from "expo-router";
import {Hub} from "../src/server/Hub";

export default function Screen() {
    const {section, open} = useLocalSearchParams<{ section?: string; open?: string }>();
    return <Hub initial={section} request={open}/>;
}
