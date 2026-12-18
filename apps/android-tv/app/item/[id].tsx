// A title's page (details, seasons and episodes) comes with the browse
// screens in a later phase; Home's cards open it already.
import {ComingLater} from "../../src/Page";

export default function Item() {
    return <ComingLater title="Details" icon="mdi:information-outline"/>;
}
