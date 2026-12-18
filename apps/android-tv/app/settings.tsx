// Settings from the account menu: the same hub as /server (src/server/Hub.tsx),
// opened on the first personal section, Home & navigation.
import {Hub} from "../src/server/Hub";

export default function Screen() {
    return <Hub initial="customize"/>;
}
