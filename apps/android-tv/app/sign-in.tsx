// Signing this TV in to the chosen server. First by pairing: a QR code of the
// server's /pair page and the code in large type, approved on the Playarr
// phone app (apps/mobile/app/pair.tsx) or in a browser at <server>/pair
// (apps/web/src/pages/Pair.tsx). The fallback is a Plex PIN entered at
// plex.tv/link, as the phone's own sign-in does. Either way this screen moves
// on by itself: the session signs in, and the guards open Home.
import {useEffect, useState} from "react";
import {ActivityIndicator, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {formatCode} from "@playarr/core";
import {colors, radius, tv} from "@playarr/theme";
import {Button, QrCode} from "@playarr/ui-native";
import {useSession} from "@playarr/app-native";
import {Page, textStyle} from "../src/Page";
import {useBackHandler} from "../src/tv";
import {shortUrl} from "../src/signin/parts";
import {expiresIn, useClock, usePairing, usePlexPin} from "../src/signin/codes";
import {publishPairCode} from "../src/signin/phoneSetup";

const QR_SIZE = 280;
const PLEX_LINK = "https://plex.tv/link";

/** The QR code on its card, or a spinner while there is no code yet. */
function QrTile({value, label}: { value?: string; label: string }) {
    return (
        <View className="items-center justify-center bg-content1 border border-divider"
              style={{width: QR_SIZE + 32, height: QR_SIZE + 32, borderRadius: radius.large}}>
            {value ? <QrCode value={value} size={QR_SIZE} accessibilityLabel={label}/> : <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>}
        </View>
    );
}

/** The code in large type, spaced for reading across a room. */
function BigCode({code}: { code?: string }) {
    return (
        <View className="rounded-large bg-content1 border border-divider items-center justify-center px-6" style={{height: 84, alignSelf: "flex-start"}}>
            <Text className="text-primary font-bold" style={{fontSize: 52, lineHeight: 60, letterSpacing: 6}} accessibilityLabel={code ? `Code ${code.split("").join(" ")}` : "Getting a code"}>
                {code ?? "· · · ·"}
            </Text>
        </View>
    );
}

function Step({n, children}: { n: number; children: string }) {
    return (
        <View className="flex-row gap-3">
            <View className="rounded-full items-center justify-center" style={{width: 26, height: 26, backgroundColor: `${colors.primary.DEFAULT}26`}}>
                <Text className="text-primary font-bold" style={textStyle("meta")}>{n}</Text>
            </View>
            <Text className="flex-1 text-default-600" style={textStyle("body")}>{children}</Text>
        </View>
    );
}

export default function SignIn() {
    const router = useRouter();
    const {state} = useSession();
    const server = state.status === "signed-out" ? state.server : null;
    const [plex, setPlex] = useState(false);
    const pairing = usePairing(!plex);
    const pin = usePlexPin(plex);
    const now = useClock();
    // A phone that sent this TV its server waits for this code to approve it
    const pairCode = pairing.code?.code;
    const serverUrl = server?.url;
    useEffect(() => {
        if (pairCode && serverUrl) publishPairCode(serverUrl, pairCode);
    }, [pairCode, serverUrl]);
    const serverName = server?.name ?? (server ? shortUrl(server.url) : "your server");
    const pairPage = server ? `${shortUrl(server.url)}/pair` : "/pair";

    const otherServer = () => (router.canGoBack() ? router.back() : router.replace("/connect"));
    // Back from the Plex PIN goes back to pairing; from pairing, to choosing a server
    useBackHandler(() => {
        if (plex) {
            setPlex(false);
            return true;
        }
        if (!router.canGoBack()) {
            router.replace("/connect");
            return true;
        }
        return false;
    });

    const active = plex ? pin : pairing;
    const code = plex ? pin.code?.code : pairing.code ? formatCode(pairing.code.code) : undefined;
    const qr = plex ? (pin.code ? PLEX_LINK : undefined) : pairing.code?.url;

    return (
        <Page scroll={false}>
            <View className="flex-1 flex-row items-center" style={{gap: 56, paddingHorizontal: tv.safe.horizontal}}>
                <View className="items-center gap-3">
                    <QrTile value={qr} label={plex ? "QR code of plex.tv/link" : `QR code of ${pairPage}`}/>
                    <Text className="text-default-500 text-center" style={textStyle("meta")}>
                        {plex ? "Scan to open plex.tv/link" : "Scan with your phone's camera or the Playarr app"}
                    </Text>
                </View>
                <View className="flex-1 gap-5">
                    <View className="gap-2">
                        <Text className="text-foreground font-bold" style={textStyle("h1")}>
                            {plex ? "Sign in with Plex" : `Sign in to ${serverName}`}
                        </Text>
                        <Text className="text-default-500" style={textStyle("body")}>
                            {plex
                                ? `${serverName} lets in the people who can see its libraries.`
                                : "Approve this TV from a phone or computer that's signed in to Playarr."}
                        </Text>
                    </View>
                    {active.error ? (
                        <View className="gap-3">
                            <Text className="text-danger" style={textStyle("body")}>{active.error}</Text>
                            <View className="flex-row">
                                {/* After a sign-in whose account didn't load, this retries the account (the code is used up) */}
                                <Button color="primary" icon="mdi:refresh" hasTVPreferredFocus
                                        onPress={() => {
                                            if (!active.starting) void active.retry();
                                        }}>Try again</Button>
                            </View>
                        </View>
                    ) : active.idle ? (
                        <View className="gap-3">
                            <Text className="text-foreground font-semibold" style={textStyle("h2")}>Still there?</Text>
                            <Text className="text-default-500" style={textStyle("body")}>
                                The codes ran out without being used. Get a new one when you're ready.
                            </Text>
                            <View className="flex-row">
                                <Button color="primary" icon="mdi:refresh" hasTVPreferredFocus onPress={() => void active.refresh()}>Get a new code</Button>
                            </View>
                        </View>
                    ) : (
                        <>
                            <View className="gap-3">
                                {plex ? (
                                    <>
                                        <Step n={1}>Open plex.tv/link on your phone or computer, or scan the QR code.</Step>
                                        <Step n={2}>Enter this code there.</Step>
                                    </>
                                ) : (
                                    <>
                                        <Step n={1}>Scan the QR code, or open the Playarr phone app and choose Sign in a TV.</Step>
                                        <Step n={2}>{`Or open ${pairPage} in a browser and enter this code.`}</Step>
                                    </>
                                )}
                            </View>
                            <BigCode code={code}/>
                            <Text className="text-default-500" style={textStyle("meta")}>
                                {code && active.expiresAt ? `${expiresIn(active.expiresAt, now)}. A new one comes by itself. This screen moves on once it's approved.` : "Getting a code…"}
                            </Text>
                        </>
                    )}
                    <View className="flex-row flex-wrap gap-3 pt-2">
                        <Button color="primary" variant="flat" icon={plex ? "mdi:qrcode" : "mdi:plex"} hasTVPreferredFocus={!active.error && !active.idle}
                                onPress={() => setPlex(p => !p)}>
                            {plex ? "Pair with a phone instead" : "Sign in with Plex instead"}
                        </Button>
                        {active.account || active.idle ? null : (
                            <Button variant="flat" icon="mdi:refresh" onPress={() => void active.refresh()}>New code</Button>
                        )}
                        <Button variant="light" icon="mdi:server-network" onPress={otherServer}>Use another server</Button>
                    </View>
                </View>
            </View>
        </Page>
    );
}
