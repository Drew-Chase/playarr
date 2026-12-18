// Connecting this TV to a Playarr server. Choosing a server and pairing by QR
// code come in the sign-in phase; until then this says so, and offers Home
// with sample titles to look around (and to try the D-pad).
import {useEffect, useState} from "react";
import {View} from "react-native";
import {useRouter} from "expo-router";
import {Button} from "@playarr/ui-native";
import {useSession} from "@playarr/app-native";
import {Empty, Page} from "../src/Page";
import {usePreview} from "../src/preview";

export default function Connect() {
    const router = useRouter();
    const {state} = useSession();
    const {previewing, setPreviewing} = usePreview();
    // Home's guard opens only after previewing is set and rendered, so go
    // there in an effect: a replace sent in the same press would still meet
    // the closed guard, which redirects it back to connect.
    const [opening, setOpening] = useState(false);
    useEffect(() => {
        if (opening && previewing) router.replace("/");
    }, [opening, previewing, router]);
    const server = state.status === "signed-out" ? state.server : null;
    return (
        <Page scroll={false}>
            <View className="flex-1 items-center justify-center">
                <Empty icon="mdi:lan-connect" title="Connect to your Playarr server"
                       text={server
                           ? `This TV isn't signed in to ${server.name ?? server.url}. Signing in by QR code comes in a later phase.`
                           : "Finding servers on your network and pairing by QR code come in a later phase."}>
                    <Button color="primary" size="lg" icon="mdi:television-play" hasTVPreferredFocus
                            onPress={() => {
                                setPreviewing(true);
                                setOpening(true);
                            }}>
                        Look around with sample titles
                    </Button>
                </Empty>
            </View>
        </Page>
    );
}
