// Connecting this TV to a Playarr server, as the phone's connect screen does:
// servers announcing themselves on the network, servers used before, and
// typing the address with the on-screen keyboard (or the TV's own, from the
// address field). First of all, a QR code for the phone app, which sends the
// TV its server and approves it in one go (src/signin/phoneSetup.ts). Choosing one checks it (servers.ts), then pairing by QR
// code follows on /sign-in. A TV that was signed out still knows its server
// and offers to sign in to it first; one that couldn't reach its server at
// start still holds its token and offers to reconnect with it, rather than
// pairing again as a second device. "Look around with sample titles" opens
// Home without a server.
import {useEffect, useRef, useState} from "react";
import {ActivityIndicator, ScrollView, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {colors, radius, tv} from "@playarr/theme";
import {Button, Focusable, focusFill, Icon, Input, Keyboard, QrCode} from "@playarr/ui-native";
import {checkServer, isInsecureRemote, normalizeAddress, type Server, useNearbyServers, useRecentServers, useSession} from "@playarr/app-native";
import {Page, textStyle} from "../src/Page";
import {usePreview} from "../src/preview";
import {useBackHandler, useRemote} from "../src/tv";
import {Lead, PickRow, SectionTitle, shortUrl} from "../src/signin/parts";
import {usePhoneSetup} from "../src/signin/phoneSetup";

const SETUP_QR = 148;

/** The QR code for the phone app, with what to do beside it; a spinner while a phone sets the TV up. */
function PhoneSetup({link, busy, error}: { link: string | null; busy: boolean; error?: string }) {
    if (!link) return null;
    return (
        <View className="gap-2">
            <View className="flex-row items-center gap-4">
                <QrCode value={link} size={SETUP_QR} accessibilityLabel="QR code to set up this TV from the Playarr phone app"/>
                <View className="flex-1 gap-1">
                    {busy ? (
                        <>
                            <ActivityIndicator color={colors.primary.DEFAULT} style={{alignSelf: "flex-start"}}/>
                            <Text className="text-foreground font-semibold" style={textStyle("body")}>Setting up from your phone…</Text>
                        </>
                    ) : (
                        <>
                            <Text className="text-foreground font-semibold" style={textStyle("body")}>Set up with your phone</Text>
                            <Text className="text-default-500" style={textStyle("meta")}>In the Playarr app, open More, choose Sign in a TV and scan this code.</Text>
                        </>
                    )}
                </View>
            </View>
            {error ? <Text className="text-danger" style={textStyle("meta")} numberOfLines={3}>{error}</Text> : null}
        </View>
    );
}

/** Keys an address needs beyond letters and digits. */
const ADDRESS_KEYS = [".", ":", "/", "-", "_"];

/** Typing the address: the on-screen keyboard, and the field for the TV's own keyboard. */
function TypeAddress({onConnect, onCancel}: { onConnect: (address: string) => Promise<void>; onCancel: () => void }) {
    const [address, setAddress] = useState("");
    const [checking, setChecking] = useState(false);
    const [error, setError] = useState<string>();
    const normalized = normalizeAddress(address);
    useBackHandler(() => {
        onCancel();
        return true;
    });
    const edit = (text: string) => {
        setAddress(text);
        setError(undefined);
    };
    const connect = async () => {
        if (!normalized || checking) return;
        setChecking(true);
        setError(undefined);
        try {
            await onConnect(address);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setChecking(false);
        }
    };
    return (
        <View className="flex-1 flex-row" style={{gap: 48, paddingHorizontal: tv.safe.horizontal}}>
            <View style={{paddingTop: 8}}>
                <Keyboard value={address} onChange={edit} symbols={ADDRESS_KEYS} maxLength={120} autoFocus/>
            </View>
            <View className="flex-1 gap-4">
                <Lead icon="mdi:form-textbox" title="Type its address"
                      text="The address you open Playarr at in a browser, such as 192.168.1.10:3698."/>
                <Input value={address} onChangeText={edit} placeholder="192.168.1.10:3698" autoCapitalize="none" autoCorrect={false}
                       keyboardType="url" returnKeyType="go" onSubmitEditing={() => void connect()} error={error}
                       description={normalized && isInsecureRemote(normalized)
                           ? "This address isn't on your home network and doesn't use HTTPS, so your sign-in could be read on the way."
                           : "Select the field to type with the TV's own keyboard instead."}/>
                {/* No isLoading on Connect: a loading button disables itself and would drop the focus it holds; connect() ignores presses while checking */}
                <View className="flex-row items-center gap-3">
                    <Button color="primary" size="lg" icon="mdi:arrow-right" isDisabled={!normalized}
                            onPress={() => void connect()}>Connect</Button>
                    <Button variant="flat" size="lg" onPress={onCancel}>Back</Button>
                    {checking ? <ActivityIndicator color={colors.primary.DEFAULT}/> : null}
                </View>
            </View>
        </View>
    );
}

/** The small button after a recent server's row that takes it off the list. */
function RemoveButton({label, onPress}: { label: string; onPress: () => void }) {
    return (
        <Focusable onPress={onPress} rounded={radius.medium} look="fill" accessibilityRole="button" accessibilityLabel={`Remove ${label}`}>
            {({focused}) => (
                <View key={focused ? "focused" : "rest"} className="items-center justify-center rounded-medium" style={{width: 64, height: 64, backgroundColor: focused ? "transparent" : colors.content1}}>
                    <Icon icon="mdi:close" size={22} color={focused ? colors.danger.DEFAULT : colors.default[400]}/>
                </View>
            )}
        </Focusable>
    );
}

export default function Connect() {
    const router = useRouter();
    const {state, chooseServer, device, refreshUser} = useSession();
    const {previewing, setPreviewing} = usePreview();
    const {servers: nearby, scanning} = useNearbyServers();
    const recent = useRecentServers();
    const [typing, setTyping] = useState(false);
    // Back from typing an address puts the focus on "Type an address" again, not on the first row
    const [typedBefore, setTypedBefore] = useState(false);
    const [picking, setPicking] = useState<string>();
    const [pickError, setPickError] = useState<string>();

    // Home's guard opens only after previewing is set and rendered, so go
    // there in an effect: a replace sent in the same press would still meet
    // the closed guard, which redirects it back to connect.
    const [opening, setOpening] = useState(false);
    useEffect(() => {
        if (opening && previewing) router.replace("/");
    }, [opening, previewing, router]);

    // /sign-in opens only once the session says a server is chosen, so go on in an effect, as the phone does
    const [chosen, setChosen] = useState(false);
    useEffect(() => {
        if (!chosen || state.status !== "signed-out") return;
        setChosen(false);
        setTyping(false);
        router.push("/sign-in");
    }, [chosen, state.status, router]);

    // The phone app can send this TV its server at any time on this screen, also while typing
    const phone = usePhoneSetup(true, () => setChosen(true));

    const use = async (address: string) => {
        await chooseServer(await checkServer(address, undefined, device.noun));
        setChosen(true);
    };
    // A check already running: ignore the press (the rows stay focusable, see PickRow)
    const pick = async (url: string) => {
        if (picking) return;
        setPicking(url);
        setPickError(undefined);
        try {
            await use(url);
        } catch (err) {
            setPickError(err instanceof Error ? err.message : String(err));
        } finally {
            setPicking(undefined);
        }
    };

    // Signed out of a server this TV still knows: offer it first
    const current: Server | null = state.status === "signed-out" ? state.server : null;
    // Its token is kept but the server couldn't be reached: try the token again
    const offline = state.status === "signed-out" && !!state.offline;
    const reconnect = async () => {
        if (!current || picking) return;
        setPicking(current.url);
        setPickError(undefined);
        try {
            // Signed in: the guards open Home
            if (!(await refreshUser())) setPickError(`Couldn't reconnect to ${current.name ?? shortUrl(current.url)}. Check that it's running, then try again.`);
        } finally {
            setPicking(undefined);
        }
    };
    const others = recent.servers.filter(s => s.url !== current?.url);

    // Lists that fill in late (recent servers, then mDNS for up to 30 s) may
    // take the first focus only until the remote is used, so a row showing up
    // never pulls focus away from where someone moved it.
    const moved = useRef(false);
    const touch = () => {
        moved.current = true;
    };
    useRemote({up: touch, down: touch, left: touch, right: touch, select: touch});
    const late = !moved.current;
    // The first nearby server takes focus when it shows up, unless there was something to resume; kept once given
    const nearbyFocus = useRef<string | null>(null);
    if (late && !current && !others.length && recent.loaded && !nearbyFocus.current && nearby.length && !nearby[0].tooOld) {
        nearbyFocus.current = nearby[0].url;
    }

    if (typing) {
        return (
            <Page scroll={false}>
                <TypeAddress onConnect={use} onCancel={() => {
                    setTyping(false);
                    setTypedBefore(true);
                }}/>
            </Page>
        );
    }

    return (
        <Page scroll={false}>
            <View className="flex-1 flex-row" style={{gap: 48, paddingHorizontal: tv.safe.horizontal}}>
                <View className="gap-6" style={{width: 320}}>
                    <Lead icon="mdi:server-network" title="Connect to Playarr"
                          text="This TV talks to your own Playarr server. Nothing goes anywhere else."/>
                    <PhoneSetup link={phone.link} busy={phone.busy} error={phone.error}/>
                    {pickError ? <Text className="text-danger" style={textStyle("body")}>{pickError}</Text> : null}
                    <View className="flex-row">
                        <Button variant="flat" icon="mdi:television-play" onPress={() => {
                            setPreviewing(true);
                            setOpening(true);
                        }}>
                            Look around with sample titles
                        </Button>
                    </View>
                </View>
                <ScrollView className="flex-1" showsVerticalScrollIndicator={false}
                            contentContainerStyle={{gap: 10, paddingVertical: 12, paddingHorizontal: 12}}>
                    {current && offline ? (
                        <>
                            <SectionTitle title="Couldn't reach your server"/>
                            <PickRow icon="mdi:refresh" title={`Reconnect to ${current.name ?? shortUrl(current.url)}`}
                                     detail={`${shortUrl(current.url)} · this TV is still signed in`} busy={picking === current.url}
                                     hasTVPreferredFocus={!typedBefore} onPress={() => void reconnect()}/>
                            <PickRow icon="mdi:login" title="Sign in again" detail="Pair this TV anew"
                                     onPress={() => router.push("/sign-in")}/>
                        </>
                    ) : current ? (
                        <>
                            <SectionTitle title="Signed out"/>
                            <PickRow icon="mdi:login" title={`Sign in to ${current.name ?? shortUrl(current.url)}`}
                                     detail={shortUrl(current.url)} hasTVPreferredFocus={!typedBefore} onPress={() => router.push("/sign-in")}/>
                        </>
                    ) : null}
                    {others.length ? (
                        <>
                            <SectionTitle title="Used before"/>
                            {others.map((s, i) => (
                                <PickRow key={s.url} icon="mdi:history" title={s.name ?? shortUrl(s.url)}
                                         detail={`${shortUrl(s.url)}${s.version ? ` · ${s.version}` : ""}`}
                                         busy={picking === s.url}
                                         hasTVPreferredFocus={late && !typedBefore && !current && i === 0} onPress={() => void pick(s.url)}
                                         trailing={<RemoveButton label={s.name ?? shortUrl(s.url)} onPress={() => recent.forget(s.url)}/>}/>
                            ))}
                        </>
                    ) : null}
                    <SectionTitle title="On your network" busy={scanning}/>
                    {nearby.length ? nearby.map(s => (
                        <PickRow key={s.url} icon="mdi:server" title={s.name}
                                 detail={s.tooOld ? "Too old for this app: update Playarr first" : `${shortUrl(s.url)}${s.version ? ` · ${s.version}` : ""}`}
                                 disabled={s.tooOld} busy={picking === s.url}
                                 hasTVPreferredFocus={!typedBefore && nearbyFocus.current === s.url} onPress={() => void pick(s.url)}/>
                    )) : (
                        <Text className="text-default-500 px-1" style={textStyle("body")}>
                            {scanning ? "Looking for Playarr servers…" : "No Playarr servers found. Check that this TV is on the same network, or type the address."}
                        </Text>
                    )}
                    <SectionTitle title="Somewhere else"/>
                    <PickRow icon="mdi:form-textbox" title="Type an address" detail="With the on-screen keyboard or the TV's own"
                             hasTVPreferredFocus={typedBefore || (late && recent.loaded && !current && !others.length && !nearbyFocus.current)}
                             onPress={() => {
                                 if (!picking) setTyping(true);
                             }}/>
                </ScrollView>
            </View>
        </Page>
    );
}
