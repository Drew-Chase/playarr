// Calendar, a top-level screen with the bar: what Sonarr and Radarr expect,
// by month, week, the days ahead (Upcoming) or one day. Before signing in
// it shows made-up events, so the screen can be tried with no server.
import {useSession} from "@playarr/app-native";
import {CalendarScreen} from "../src/calendar/CalendarScreen";

export default function Screen() {
    const {state} = useSession();
    return <CalendarScreen signedIn={state.status === "signed-in"}/>;
}
