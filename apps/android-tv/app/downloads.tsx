// Downloads from the top bar's download button (with the count of active
// downloads on it): the hub (src/server/Hub.tsx) opened on the download
// clients' queue.
import {Hub} from "../src/server/Hub";

export default function Screen() {
    return <Hub initial="downloads"/>;
}
