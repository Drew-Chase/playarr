import {Empty, Page} from "../../src/Page";
import {useUser} from "../../src/session";

export default function HomeScreen() {
    const user = useUser();
    return (
        <Page title="Home">
            <Empty title={`Signed in as ${user.title}`} text="Home rows come in a later step."/>
        </Page>
    );
}
