// Approve a TV that is waiting to sign in, after scanning its QR code (or
// typing the code it shows): which TV, which server, who to sign it in as
// (you or a Plex Home profile), then approve or turn it away. The TV is
// polling and moves on by itself within a few seconds of approval. The web
// does the same at /pair (apps/web/src/pages/Pair.tsx).
//
// A TV with no server yet shows playarr://pair?tv=<address:port>&key=… instead:
// this screen first sends it this phone's server (the TV's own small setup
// server, apps/android-tv/src/signin/phoneSetup.ts), and the TV answers with
// the pairing code it then shows, approved here as usual.
import {type ReactNode, useEffect, useRef, useState} from "react";
import {ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View} from "react-native";
import {useLocalSearchParams, useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {useMutation, useQuery} from "@tanstack/react-query";
import {cleanCode, DEVICE_CODE_LENGTH, devicesApi, formatCode, plexApi, platformName} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input} from "@playarr/ui-native";
import {Header} from "../src/Header";
import {type PairTarget, Scanner} from "../src/Scanner";
import {useSession, useUser} from "@playarr/app-native";

function Detail({icon, children}: { icon: string; children: ReactNode }) {
    return (
        <View className="flex-row items-center gap-3 py-2">
            <Icon icon={icon} size={20} color={colors.default[500]}/>
            <Text className="flex-1 text-foreground text-sm" numberOfLines={1}>{children}</Text>
        </View>
    );
}

function Choice({title, note, selected, locked, onPress}: {
    title: string; note?: string; selected: boolean; locked?: boolean; onPress: () => void;
}) {
    return (
        <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{selected}}
                   className={`flex-row items-center gap-3 px-4 py-3 rounded-medium border ${selected ? "border-primary bg-primary/10" : "border-divider"}`}>
            <Icon icon={selected ? "mdi:radiobox-marked" : "mdi:radiobox-blank"} size={22}
                  color={selected ? colors.primary.DEFAULT : colors.default[400]}/>
            <View className="flex-1">
                <Text className="text-foreground text-base">{title}</Text>
                {note ? <Text className="text-default-500 text-xs">{note}</Text> : null}
            </View>
            {locked ? <Icon icon="mdi:lock-outline" size={18} color={colors.default[400]}/> : null}
        </Pressable>
    );
}

/** The middle of the screen: an icon, a title and a line under it. */
function Lead({icon, title, text, tone = "primary"}: { icon: string; title: string; text?: string; tone?: "primary" | "muted" }) {
    return (
        <View className="items-center gap-3 pt-4">
            <View className={`w-16 h-16 rounded-full items-center justify-center ${tone === "primary" ? "bg-primary/15" : "bg-default-100"}`}>
                <Icon icon={icon} size={34} color={tone === "primary" ? colors.primary.DEFAULT : colors.default[400]}/>
            </View>
            <Text className="text-foreground text-2xl font-bold text-center">{title}</Text>
            {text ? <Text className="text-default-500 text-sm text-center px-4">{text}</Text> : null}
        </View>
    );
}

function EnterCode({onCode, onScan}: { onCode: (code: string) => void; onScan: () => void }) {
    const [value, setValue] = useState("");
    const code = cleanCode(value).slice(0, DEVICE_CODE_LENGTH);
    const ready = code.length === DEVICE_CODE_LENGTH;
    return (
        <View className="gap-6">
            <Lead icon="mdi:television-play" title="Sign in a TV"
                  text="Open Playarr on the TV and choose to sign in with your phone. Type the code it shows."/>
            <Input value={formatCode(code)} onChangeText={setValue} placeholder="ABCD-2345" autoCapitalize="characters"
                   autoCorrect={false} autoFocus maxLength={9} returnKeyType="go"
                   onSubmitEditing={() => ready && onCode(code)}/>
            <Button color="primary" size="lg" isDisabled={!ready} onPress={() => onCode(code)}>Next</Button>
            <Button variant="light" color="primary" icon="mdi:qrcode-scan" onPress={onScan}>Scan the QR code instead</Button>
        </View>
    );
}

function Approve({code, onDone, onOther}: { code: string; onDone: (name: string) => void; onOther: () => void }) {
    const user = useUser();
    const {state} = useSession();
    const server = state.status === "signed-in" ? state.server : undefined;
    const pairing = useQuery({
        queryKey: ["pairing", code], queryFn: () => devicesApi.pairing(code), retry: false,
        // Notice when the code runs out while this is open
        refetchInterval: 30_000,
    });
    const profiles = useQuery({queryKey: ["auth", "profiles"], queryFn: plexApi.getProfiles, retry: false, enabled: !user.isGuest});
    const others = (profiles.data ?? []).filter(p => !p.current);
    const [profile, setProfile] = useState<number | "me">("me");
    const [pin, setPin] = useState("");
    const chosen = others.find(p => p.id === profile);
    const approve = useMutation({
        mutationFn: () => devicesApi.approve(code, chosen?.id, chosen?.protected ? pin : undefined),
        onSuccess: r => onDone(r.name),
    });
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 15_000);
        return () => clearInterval(t);
    }, []);

    if (pairing.isLoading) return <View className="py-16 items-center"><ActivityIndicator color={colors.primary.DEFAULT}/></View>;
    if (pairing.error || !pairing.data) {
        return (
            <View className="gap-6">
                <Lead icon="mdi:television-off" tone="muted" title="This code isn't waiting"
                      text={(pairing.error as Error | null)?.message ?? "It may have expired or been used already. Get a new one on the TV."}/>
                <Button color="primary" icon="mdi:qrcode-scan" onPress={onOther}>Scan again</Button>
            </View>
        );
    }
    const p = pairing.data;
    const minutes = Math.max(0, Math.ceil((p.expiresAt - now) / 60_000));
    return (
        <View className="gap-6">
            <Lead icon="mdi:television-play" title="Sign in this TV?" text="Only approve a TV you can see in front of you."/>

            <View className="bg-content1 rounded-large border border-divider px-4 py-2">
                <Text className="text-default-500 text-xs pt-1">Waiting to sign in</Text>
                <Detail icon="mdi:television">{p.name}</Detail>
                <Detail icon="mdi:devices">{platformName(p.platform)} · code {formatCode(p.code)}</Detail>
                <Detail icon="mdi:server-network">{server?.name ?? "Playarr"}</Detail>
                <Detail icon="mdi:timer-sand">{minutes ? `Code expires in ${minutes} min` : "Code expires in under a minute"}</Detail>
            </View>

            {others.length ? (
                <View className="gap-2">
                    <Text className="text-default-500 text-xs font-semibold uppercase">Sign it in as</Text>
                    <Choice title={user.title} note="You" selected={profile === "me"} onPress={() => {
                        setProfile("me");
                        setPin("");
                    }}/>
                    {others.map(o => (
                        <Choice key={o.id} title={o.title} note={o.restricted ? "Managed profile" : undefined} locked={o.protected}
                                selected={profile === o.id} onPress={() => {
                            setProfile(o.id);
                            setPin("");
                        }}/>
                    ))}
                    {chosen?.protected ? (
                        <Input label={`${chosen.title}'s PIN`} value={pin} onChangeText={v => setPin(v.replace(/\D/g, ""))}
                               keyboardType="number-pad" secureTextEntry maxLength={8}/>
                    ) : null}
                </View>
            ) : null}

            <Text className="text-default-500 text-xs">
                The TV can do whatever {chosen ? chosen.title : "you"} can do in Playarr until it's signed out under Devices.
            </Text>
            {approve.error ? <Text className="text-danger text-sm">{(approve.error as Error).message}</Text> : null}
            <View className="flex-row gap-3">
                <View className="flex-1">
                    <Button variant="flat" size="lg" icon="mdi:close" onPress={onOther}>Not this TV</Button>
                </View>
                <View className="flex-1">
                    <Button color="primary" size="lg" icon="mdi:check" isLoading={approve.isPending}
                            isDisabled={!!chosen?.protected && pin.length < 4} onPress={() => approve.mutate()}>Sign it in</Button>
                </View>
            </View>
        </View>
    );
}

/** How long to wait for the TV to connect to the server and get its code. */
const SETUP_TIMEOUT_MS = 45_000;

/**
 * Sends a TV with no server this phone's server, and hands on the pairing code
 * it answers with. The phone and the TV must be on the same network.
 */
function SetUpTv({tv, setupKey, onCode, onOther}: { tv: string; setupKey: string; onCode: (code: string) => void; onOther: () => void }) {
    const {state} = useSession();
    const server = state.status === "signed-in" ? state.server.url : null;
    const [error, setError] = useState<string>();
    const [attempt, setAttempt] = useState(0);
    const onCodeRef = useRef(onCode);
    onCodeRef.current = onCode;
    useEffect(() => {
        if (!server) return;
        const abort = new AbortController();
        // Leaving the screen aborts too, and then nothing is shown
        let live = true;
        const timer = setTimeout(() => abort.abort(), SETUP_TIMEOUT_MS);
        setError(undefined);
        (async () => {
            try {
                const res = await fetch(`http://${tv}/setup`, {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({key: setupKey, server}),
                    signal: abort.signal,
                });
                const body = await res.json().catch(() => ({})) as { code?: string; error?: string };
                const code = cleanCode(body.code ?? "");
                if (!live) return;
                if (res.ok && code.length === DEVICE_CODE_LENGTH) onCodeRef.current(code);
                else setError(body.error || `The TV answered with an error (${res.status}).`);
            } catch {
                if (!live) return;
                setError(abort.signal.aborted ? "The TV took too long to answer. Try again." : "Couldn't reach the TV. Check that your phone is on the same Wi-Fi as the TV, then try again.");
            } finally {
                clearTimeout(timer);
            }
        })();
        return () => {
            live = false;
            clearTimeout(timer);
            abort.abort();
        };
    }, [tv, setupKey, server, attempt]);

    if (error) {
        return (
            <View className="gap-6">
                <Lead icon="mdi:television-off" tone="muted" title="Couldn't set up the TV" text={error}/>
                <Button color="primary" size="lg" icon="mdi:refresh" onPress={() => setAttempt(a => a + 1)}>Try again</Button>
                <Button variant="flat" icon="mdi:qrcode-scan" onPress={onOther}>Scan again</Button>
            </View>
        );
    }
    return (
        <View className="gap-6 items-center">
            <Lead icon="mdi:television" title="Setting up the TV"
                  text={`Sending it ${server ? server.replace(/^https?:\/\//, "") : "your server"}. It connects, then asks you to approve it.`}/>
            <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
        </View>
    );
}

export default function PairScreen() {
    const params = useLocalSearchParams<{ code?: string; tv?: string; key?: string }>();
    const router = useRouter();
    const [code, setCode] = useState(cleanCode(params.code ?? ""));
    // A TV with no server yet, from its QR code (or a playarr://pair?tv=… link)
    const [setup, setSetup] = useState(params.tv && params.key ? {tv: params.tv, key: params.key} : null);
    const scanned = (target: PairTarget) => {
        if ("code" in target) {
            setSetup(null);
            setCode(target.code);
        } else {
            setCode("");
            setSetup(target);
        }
    };
    const [done, setDone] = useState<string | null>(null);
    const [scanning, setScanning] = useState(false);
    const valid = code.length === DEVICE_CODE_LENGTH;

    return (
        <SafeAreaView className="flex-1 bg-background">
            <Header title=""/>
            <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
                <ScrollView contentContainerClassName="px-5 pb-10" keyboardShouldPersistTaps="handled">
                    {done ? (
                        <View className="gap-6">
                            <Lead icon="mdi:check-bold" title={`${done} is signed in`}
                                  text="It finishes on its own in a few seconds. You can put your phone away."/>
                            <Button color="primary" size="lg" onPress={() => router.canGoBack() ? router.back() : router.replace("/")}>Done</Button>
                        </View>
                    ) : setup && !valid ? (
                        <SetUpTv key={`${setup.tv}/${setup.key}`} tv={setup.tv} setupKey={setup.key}
                                 onCode={c => {
                                     setSetup(null);
                                     setCode(c);
                                 }}
                                 onOther={() => {
                                     setSetup(null);
                                     setScanning(true);
                                 }}/>
                    ) : valid ? (
                        <Approve key={code} code={code} onDone={setDone} onOther={() => {
                            setCode("");
                            setScanning(true);
                        }}/>
                    ) : (
                        <EnterCode onCode={setCode} onScan={() => setScanning(true)}/>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>
            <Scanner visible={scanning} onClose={() => setScanning(false)} onPair={scanned}/>
        </SafeAreaView>
    );
}
