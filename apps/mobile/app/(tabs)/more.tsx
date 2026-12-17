import {Text, View} from "react-native";
import {Button, Card} from "@playarr/ui-native";
import {Page} from "../../src/Page";
import {useSession, useUser} from "../../src/session";

export default function MoreScreen() {
    const user = useUser();
    const {state, signOut, forgetServer} = useSession();
    const server = state.status === "signed-in" ? state.server : null;
    return (
        <Page title="More">
            <View className="gap-4 px-4">
                <Card title={user.title} description={server ? `${server.name ?? "Playarr"} · ${server.url}` : undefined}>
                    <View className="flex-row flex-wrap gap-2">
                        <Button variant="flat" icon="mdi:logout" onPress={() => void signOut()}>Sign out</Button>
                        <Button variant="flat" icon="mdi:server-network" onPress={() => void forgetServer()}>Switch server</Button>
                    </View>
                </Card>
                {server?.version ? <Text className="text-default-500 text-xs px-1">Playarr {server.version}</Text> : null}
            </View>
        </Page>
    );
}
