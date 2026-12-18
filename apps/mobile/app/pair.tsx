// Approve a TV that is waiting to sign in, after scanning its QR code (or
// typing the code it shows): which TV, which server, who to sign it in as
// (you or a Plex Home profile), then approve or turn it away. The TV is
// polling and moves on by itself within a few seconds of approval. The web
// does the same at /pair (apps/web/src/pages/Pair.tsx).
import {type ReactNode, useEffect, useState} from "react";
import {ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View} from "react-native";
import {useLocalSearchParams, useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {useMutation, useQuery} from "@tanstack/react-query";
import {cleanCode, DEVICE_CODE_LENGTH, devicesApi, formatCode, plexApi, platformName} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input} from "@playarr/ui-native";
import {Header} from "../src/Header";
import {Scanner} from "../src/Scanner";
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

export default function PairScreen() {
    const params = useLocalSearchParams<{ code?: string }>();
    const router = useRouter();
    const [code, setCode] = useState(cleanCode(params.code ?? ""));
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
            <Scanner visible={scanning} onClose={() => setScanning(false)} onPair={setCode}/>
        </SafeAreaView>
    );
}
