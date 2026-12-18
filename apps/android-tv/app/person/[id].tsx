// A cast or crew member (src/search/person). Params: id (a TMDB person id,
// or "lookup" with name, and tmdb and type to tell namesakes apart, to find a
// Plex cast member on TMDB first, as on the phone), name. Pushed over the
// screen it opened from, without the top bar; Back pops it.
import {useLocalSearchParams, useRouter} from "expo-router";
import {useResolvePerson, useTmdbPerson} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {useSession} from "@playarr/app-native";
import {Empty, Page} from "../../src/Page";
import {Failed} from "../../src/ui";
import {PersonHeader} from "../../src/search/person/PersonHeader";
import {PersonPage} from "../../src/search/person/PersonPage";

type Params = { id: string; name?: string; tmdb?: string; type?: string };

export default function PersonScreen() {
    const {state} = useSession();
    const {name} = useLocalSearchParams<Params>();
    // Sample titles have no people; without a server there is nothing to show
    if (state.status !== "signed-in") {
        return <Message icon="mdi:account" title={name ?? "People"} text="Cast and crew come from your server. Connect to one to see them."/>;
    }
    return <Live/>;
}

function Live() {
    const {id, name, tmdb, type} = useLocalSearchParams<Params>();
    const lookup = id === "lookup";
    const resolved = useResolvePerson(lookup ? name ?? null : null, tmdb ?? null, type ?? null);
    const personId = lookup ? (resolved.data?.id ? String(resolved.data.id) : undefined) : id;
    const person = useTmdbPerson(personId);

    if (lookup && !personId) {
        if (resolved.isLoading) return <Page bleed><PersonHeader name={name ?? ""} loading/></Page>;
        if (resolved.error) return <Page><Failed title="Couldn't reach TMDB" error={resolved.error} onRetry={() => void resolved.refetch()}/></Page>;
        return <Message icon="mdi:account-question-outline" title={`Couldn't find ${name ?? "that person"} on TMDB`}/>;
    }
    if (person.isLoading) return <Page bleed><PersonHeader name={name ?? ""} loading/></Page>;
    if (person.error || !person.data) {
        return <Page><Failed title="Couldn't load this person" error={person.error} onRetry={() => void person.refetch()}/></Page>;
    }
    return <PersonPage person={person.data}/>;
}

/** A message with Back, focused, so OK leaves at once. */
function Message({icon, title, text}: { icon: string; title: string; text?: string }) {
    const router = useRouter();
    return (
        <Page scroll={false}>
            <Empty icon={icon} title={title} text={text}>
                <Button color="primary" icon="mdi:arrow-left" hasTVPreferredFocus onPress={() => router.back()}>Back</Button>
            </Empty>
        </Page>
    );
}
