// Switching between Plex Home profiles, from the user menu. It comes with
// signing in (phase 3); until then this says so.
import {ComingLater} from "../src/Page";

export default function Screen() {
    return <ComingLater title="Switch profile" icon="mdi:account-switch"/>;
}
