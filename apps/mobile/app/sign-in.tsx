// Sign in with Plex, like the web's Login page: Playarr asks plex.tv for a
// short code, you enter it at plex.tv/link, and the server gives this phone
// its own device token (POST /auth/pin/{id}/device).
import {useCallback, useEffect, useRef, useState} from "react";
import {ScrollView, Text, View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import * as WebBrowser from "expo-web-browser";
import {Scanner} from "../src/Scanner";
import {api, plexApi} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Card, Icon, toast} from "@playarr/ui-native";
import {deviceName, devicePlatform} from "../src/device";
import {useSession} from "@playarr/app-native";

interface Claim {
    claimed: boolean;
    token?: string;
}

const POLL_MS = 2000;
/** Plex's codes stop working after about fifteen minutes. */
const PIN_LIFETIME_MS = 14 * 60 * 1000;

export default function SignInScreen() {
    const {state, signIn, forgetServer} = useSession();
    const [scanning, setScanning] = useState(false);
    const server = state.status === "signed-out" ? state.server : undefined;
    const [pin, setPin] = useState<{ id: number; code: string; at: number }>();
    const [starting, setStarting] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

    const stop = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = undefined;
    }, []);
    useEffect(() => stop, [stop]);

    const poll = useCallback((id: number, startedAt: number) => {
        timer.current = setTimeout(async () => {
            if (Date.now() - startedAt > PIN_LIFETIME_MS) {
                setPin(undefined);
                toast.error("That code expired. Get a new one.");
                return;
            }
            try {
                const claim = await api.post<Claim>(`/auth/pin/${id}/device`, {name: deviceName(), platform: devicePlatform});
                if (claim.claimed && claim.token) {
                    void WebBrowser.dismissBrowser();
                    await signIn(claim.token);
                    return;
                }
            } catch {
                // A blip on the network: keep asking.
            }
            poll(id, startedAt);
        }, POLL_MS);
    }, [signIn]);

    const start = async () => {
        stop();
        setStarting(true);
        try {
            const p = await plexApi.requestPin();
            const at = Date.now();
            setPin({id: p.id, code: p.code, at});
            poll(p.id, at);
            await WebBrowser.openBrowserAsync("https://plex.tv/link", {
                toolbarColor: colors.background,
                controlsColor: colors.primary.DEFAULT,
            });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Couldn't start signing in");
        } finally {
            setStarting(false);
        }
    };

    return (
        <SafeAreaView className="flex-1 bg-background">
            <ScrollView contentContainerClassName="gap-6 px-5 py-8">
                <View className="gap-3 items-start">
                    <View className="w-14 h-14 rounded-large bg-primary/15 items-center justify-center">
                        <Icon icon="mdi:account-circle" size={30} color={colors.primary.DEFAULT}/>
                    </View>
                    <Text className="text-foreground text-3xl font-bold">Sign in</Text>
                    <Text className="text-default-500 text-base">
                        Use your Plex account. {server?.name ?? "Your server"} lets in the people who can see its libraries.
                    </Text>
                </View>

                {pin ? (
                    <Card title="Enter this code at plex.tv/link" description="This screen moves on by itself once you've entered it.">
                        <Text className="text-primary text-5xl font-bold tracking-widest text-center py-3" selectable>
                            {pin.code}
                        </Text>
                        <View className="flex-row flex-wrap gap-2">
                            <Button color="primary" icon="mdi:open-in-new"
                                    onPress={() => void WebBrowser.openBrowserAsync("https://plex.tv/link")}>
                                Open plex.tv/link
                            </Button>
                            <Button variant="flat" icon="mdi:refresh" onPress={() => void start()}>New code</Button>
                        </View>
                    </Card>
                ) : (
                    <View className="gap-3 items-start">
                        <Button color="primary" size="lg" icon="mdi:login" isLoading={starting} onPress={() => void start()}>
                            Sign in with Plex
                        </Button>
                        <Button variant="flat" icon="mdi:qrcode-scan" onPress={() => setScanning(true)}>
                            Scan a code from Playarr instead
                        </Button>
                    </View>
                )}

                <View className="gap-1 pt-4">
                    <Text className="text-default-500 text-xs">Connected to</Text>
                    <Text className="text-foreground text-sm">{server?.name ?? "Playarr"} · {server?.url}</Text>
                    <View className="flex-row pt-2">
                        <Button size="sm" variant="light" color="primary" icon="mdi:server-network"
                                onPress={() => {
                                    stop();
                                    void forgetServer();
                                }}>Use another server</Button>
                    </View>
                </View>
            </ScrollView>
            <Scanner visible={scanning} onClose={() => setScanning(false)}/>
        </SafeAreaView>
    );
}
