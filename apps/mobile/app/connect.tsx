// First run: choose the Playarr server. Scanning the web UI's "Connect an
// app" QR code signs in at once; servers announcing themselves on the network
// are listed next; typing the address is the fallback. A playarr://connect
// link opened from the phone's own camera lands here with its server and code.
import {useEffect, useRef, useState} from "react";
import {ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View} from "react-native";
import {router, useLocalSearchParams} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {colors} from "@playarr/theme";
import {cleanCode, DEVICE_CODE_LENGTH} from "@playarr/core";
import {Button, Card, Icon, Input, toast} from "@playarr/ui-native";
import {checkServer, isInsecureRemote, type NearbyServer, normalizeAddress, useConnectCode, useNearbyServers, useSession} from "@playarr/app-native";
import {Scanner} from "../src/Scanner";

function NearbyRow({server, busy, onPress}: { server: NearbyServer; busy: boolean; onPress: () => void }) {
    return (
        <Pressable onPress={onPress} disabled={server.tooOld || busy} accessibilityRole="button"
                   className="flex-row items-center gap-3 px-4 py-3 active:bg-content2" style={{opacity: server.tooOld ? 0.5 : 1}}>
            <Icon icon="mdi:server" size={24} color={colors.primary.DEFAULT}/>
            <View className="flex-1">
                <Text className="text-foreground text-base" numberOfLines={1}>{server.name}</Text>
                <Text className="text-default-500 text-xs" numberOfLines={1}>
                    {server.tooOld ? "Too old for this app: update it first" : `${server.url.replace(/^http:\/\//, "")}${server.version ? ` · ${server.version}` : ""}`}
                </Text>
            </View>
            {busy ? <ActivityIndicator color={colors.primary.DEFAULT}/> : <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>}
        </Pressable>
    );
}

export default function ConnectScreen() {
    const {chooseServer, state, device} = useSession();
    const [scanning, setScanning] = useState(false);
    const link = useLocalSearchParams<{ server?: string; code?: string }>();
    const {connect: connectWithCode, busy: redeeming} = useConnectCode();
    const {servers, scanning: looking} = useNearbyServers();
    const [picking, setPicking] = useState<string>();
    // A connect link opened from outside the app: sign in with it once
    const handled = useRef(false);
    useEffect(() => {
        const code = cleanCode(link.code ?? "");
        if (handled.current || !link.server || code.length !== DEVICE_CODE_LENGTH) return;
        handled.current = true;
        connectWithCode(link.server, code).catch(e => toast.error(e instanceof Error ? e.message : String(e)));
    }, [link.server, link.code, connectWithCode]);

    // This screen stays open to signed-out people (for connect links), so the guards
    // don't move on by themselves once a server is chosen. Go on once the session
    // says so, so the sign-in guard already lets the screen in
    const [chosen, setChosen] = useState(false);
    useEffect(() => {
        if (chosen && state.status === "signed-out") router.replace("/sign-in");
    }, [chosen, state.status]);
    const toSignIn = () => setChosen(true);
    const pick = async (s: NearbyServer) => {
        setPicking(s.url);
        try {
            await chooseServer(await checkServer(s.url, undefined, device.noun));
            toSignIn();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
        } finally {
            setPicking(undefined);
        }
    };
    const [address, setAddress] = useState("");
    const [checking, setChecking] = useState(false);
    const [error, setError] = useState<string>();
    const normalized = normalizeAddress(address);

    const connect = async () => {
        setChecking(true);
        setError(undefined);
        try {
            await chooseServer(await checkServer(address, undefined, device.noun));
            toSignIn();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setChecking(false);
        }
    };

    return (
        <SafeAreaView className="flex-1 bg-background">
            <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
                <ScrollView contentContainerClassName="gap-6 px-5 py-8" keyboardShouldPersistTaps="handled">
                    <View className="gap-3 items-start">
                        <View className="w-14 h-14 rounded-large bg-primary/15 items-center justify-center">
                            <Icon icon="mdi:server-network" size={30} color={colors.primary.DEFAULT}/>
                        </View>
                        <Text className="text-foreground text-3xl font-bold">Connect to Playarr</Text>
                        <Text className="text-default-500 text-base">
                            Your phone talks to your own Playarr server. Nothing goes anywhere else.
                        </Text>
                    </View>

                    <Card title="Scan the QR code" description="In Playarr on your computer, open Settings, then Connect an app.">
                        <View className="flex-row">
                            <Button color="primary" icon="mdi:qrcode-scan" isLoading={redeeming} onPress={() => setScanning(true)}>Scan</Button>
                        </View>
                    </Card>

                    <View className="gap-2">
                        <View className="flex-row items-center gap-2 px-1">
                            <Text className="flex-1 text-default-500 text-xs font-semibold uppercase">On your network</Text>
                            {looking ? <ActivityIndicator size="small" color={colors.default[400]}/> : null}
                        </View>
                        <View className="bg-content1 rounded-large overflow-hidden border border-divider">
                            {servers.length ? servers.map((s, i) => (
                                <View key={s.url} className={i ? "border-t border-divider" : ""}>
                                    <NearbyRow server={s} busy={picking === s.url} onPress={() => void pick(s)}/>
                                </View>
                            )) : (
                                <Text className="text-default-500 text-sm px-4 py-4">
                                    {looking ? "Looking for Playarr servers…" : "No Playarr servers found. Check that your phone is on the same Wi-Fi, or type the address."}
                                </Text>
                            )}
                        </View>
                    </View>

                    <Card title="Type its address" description="The address you open Playarr at in a browser.">
                        <Input
                            value={address}
                            onChangeText={t => {
                                setAddress(t);
                                setError(undefined);
                            }}
                            placeholder="192.168.1.10:3698"
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardType="url"
                            returnKeyType="go"
                            onSubmitEditing={() => normalized && void connect()}
                            error={error}
                            description={normalized && isInsecureRemote(normalized)
                                ? "This address isn't on your home network and doesn't use HTTPS, so your sign-in could be read on the way."
                                : undefined}
                        />
                        <View className="flex-row">
                            <Button variant="flat" color="primary" icon="mdi:arrow-right" isLoading={checking} isDisabled={!normalized}
                                    onPress={() => void connect()}>Connect</Button>
                        </View>
                    </Card>
                </ScrollView>
            </KeyboardAvoidingView>
            {/* A connect code signs in, and the guards then move on to Home */}
            <Scanner visible={scanning} onClose={() => setScanning(false)}/>
        </SafeAreaView>
    );
}
