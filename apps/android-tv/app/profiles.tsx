// "Who's watching?": the members of the Plex Home this TV can switch to, as
// the web's ProfileSwitcher (apps/web/src/components/ProfileSwitcher.tsx)
// does. A profile with a PIN asks for it on the ui-native CodePad. Switching
// moves this TV's device token over to the profile (POST
// /auth/profiles/{id}/switch), so everything is reloaded as that person, out
// of any watch party, from Home. Opened from the account menu's "Switch
// profile"; looking around with sample titles shows made-up profiles.
import {useState} from "react";
import {ActivityIndicator, Image, ScrollView, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {useQuery} from "@tanstack/react-query";
import {type HomeProfile, plexApi} from "@playarr/core";
import {colors, radius, tv} from "@playarr/theme";
import {Button, CodePad, Focusable, Icon, toast} from "@playarr/ui-native";
import {useParty, useSession} from "@playarr/app-native";
import {Page, textStyle} from "../src/Page";
import {useBackHandler} from "../src/tv";

const AVATAR = 112;
/** Plex Home PINs are four digits. */
const PIN_LENGTH = 4;

const SAMPLE_PROFILES: HomeProfile[] = [
    {id: 1, title: "Sample viewer", thumb: "", protected: false, restricted: false, owner: true, current: true},
    {id: 2, title: "Alex", thumb: "", protected: true, restricted: false, owner: false, current: false},
    {id: 3, title: "Kids", thumb: "", protected: false, restricted: true, owner: false, current: false},
];

function Avatar({profile, size, ring}: { profile: HomeProfile; size: number; ring?: string }) {
    return (
        <View className="items-center justify-center rounded-full overflow-hidden bg-content3"
              style={{width: size, height: size, borderWidth: 3, borderColor: ring ?? "transparent"}}>
            {profile.thumb
                ? <Image source={{uri: profile.thumb}} style={{width: size - 6, height: size - 6}}/>
                : <Text className="text-default-500 font-semibold" style={{fontSize: size / 2.6}}>{profile.title.slice(0, 1).toUpperCase()}</Text>}
        </View>
    );
}

function ProfileTile({profile, busy, first, onPress}: {
    profile: HomeProfile; busy: boolean; first: boolean; onPress: () => void;
}) {
    const note = profile.current ? "Watching now" : profile.protected ? "PIN" : profile.restricted ? "Managed" : "";
    return (
        <Focusable onPress={onPress} rounded={radius.large} hasTVPreferredFocus={first}
                   accessibilityRole="button" accessibilityLabel={note ? `${profile.title}, ${note}` : profile.title}
                   accessibilityState={{selected: profile.current, busy}}>
            {({focused}) => (
                <View className="items-center gap-2 rounded-large py-3" style={{width: AVATAR + 40, backgroundColor: focused ? colors.content2 : "transparent"}}>
                    <View>
                        <Avatar profile={profile} size={AVATAR} ring={profile.current ? colors.primary.DEFAULT : focused ? colors.foreground : undefined}/>
                        {busy ? (
                            <View className="absolute inset-0 rounded-full items-center justify-center" style={{backgroundColor: "rgba(0,0,0,0.6)"}}>
                                <ActivityIndicator color={colors.primary.DEFAULT}/>
                            </View>
                        ) : null}
                    </View>
                    <Text className="text-foreground font-semibold text-center" style={textStyle("body")} numberOfLines={1}>{profile.title}</Text>
                    <View className="flex-row items-center gap-1" style={{height: 20}}>
                        {profile.protected && !profile.current ? <Icon icon="mdi:lock" size={14} color={colors.default[500]}/> : null}
                        <Text className={profile.current ? "text-primary" : "text-default-500"} style={textStyle("meta")}>{note}</Text>
                    </View>
                </View>
            )}
        </Focusable>
    );
}

export default function Profiles() {
    const router = useRouter();
    const {state, refreshUser} = useSession();
    const party = useParty();
    const user = state.status === "signed-in" ? state.user : null;
    const sample = !user;
    // The same query (and key) as the top bar's, which decided "Switch profile" shows
    const query = useQuery({
        queryKey: ["auth", "profiles", user?.id], queryFn: plexApi.getProfiles, enabled: !!user && !user.isGuest, staleTime: 10 * 60_000,
    });
    const profiles = sample ? SAMPLE_PROFILES : query.data ?? [];
    const [chosen, setChosen] = useState<HomeProfile | null>(null);
    const [pin, setPin] = useState("");
    const [busy, setBusy] = useState<number | null>(null);
    const [error, setError] = useState("");

    const close = () => (router.canGoBack() ? router.back() : router.replace("/"));
    // Back from the PIN pad goes back to the profiles
    useBackHandler(() => {
        if (!chosen || busy !== null) return busy !== null;
        setChosen(null);
        setPin("");
        setError("");
        return true;
    });

    const switchTo = async (profile: HomeProfile, code?: string) => {
        if (sample) {
            toast("Sample profiles can't be switched to. Sign in to use your Plex Home.");
            close();
            return;
        }
        setBusy(profile.id);
        setError("");
        try {
            await plexApi.switchProfile(profile.id, code);
            // Everything on screen belongs to the previous person: out of their party, and start over from Home
            if (party.room) party.leave();
            await refreshUser();
            toast.success(`Watching as ${profile.title}`);
            router.dismissTo("/");
        } catch (e) {
            setError(e instanceof Error ? e.message : "Couldn't switch profile");
            setPin("");
            setBusy(null);
        }
    };
    const pick = (profile: HomeProfile) => {
        // Tiles stay focusable while one switches (a disabled view drops focus); presses wait
        if (busy !== null) return;
        if (profile.current) return close();
        setError("");
        if (profile.protected) {
            setChosen(profile);
            setPin("");
        } else void switchTo(profile);
    };

    if (chosen) {
        return (
            <Page scroll={false}>
                <View className="flex-1 flex-row items-center justify-center" style={{gap: 72, paddingHorizontal: tv.safe.horizontal}}>
                    <View className="items-center gap-3" style={{width: 280}}>
                        <Avatar profile={chosen} size={AVATAR}/>
                        <Text className="text-foreground font-bold text-center" style={textStyle("h1")}>{`Enter ${chosen.title}'s PIN`}</Text>
                        {error
                            ? <Text className="text-danger text-center" style={textStyle("body")}>{error}</Text>
                            : <Text className="text-default-500 text-center" style={textStyle("body")}>The profile's four-digit Plex Home PIN.</Text>}
                        {busy !== null ? <ActivityIndicator color={colors.primary.DEFAULT}/> : null}
                    </View>
                    <View className="items-center gap-4">
                        <CodePad key={chosen.id} length={PIN_LENGTH} value={pin} onChange={v => {
                            setPin(v);
                            if (v) setError("");
                        }} onComplete={code => void switchTo(chosen, code)} secret autoFocus/>
                        {/* In a row: a Focusable grows to fill its parent, which in this column would stretch it to the bottom of the screen */}
                        <View className="flex-row">
                            <Button variant="light" icon="mdi:arrow-left" isDisabled={busy !== null} onPress={() => {
                                setChosen(null);
                                setPin("");
                                setError("");
                            }}>Back to profiles</Button>
                        </View>
                    </View>
                </View>
            </Page>
        );
    }

    const firstIndex = Math.max(0, profiles.findIndex(p => p.current));
    return (
        <Page scroll={false}>
            <View className="flex-1 items-center justify-center gap-8">
                <Text className="text-foreground font-bold" style={textStyle("display")}>Who's watching?</Text>
                {query.isLoading && !sample ? <ActivityIndicator size="large" color={colors.primary.DEFAULT}/> : query.error && !sample ? (
                    <View className="items-center gap-4">
                        <Text className="text-danger" style={textStyle("body")}>{(query.error as Error).message}</Text>
                        <View className="flex-row">
                            <Button color="primary" icon="mdi:refresh" hasTVPreferredFocus onPress={() => void query.refetch()}>Try again</Button>
                        </View>
                    </View>
                ) : (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{flexGrow: 0, alignSelf: "stretch"}}
                                contentContainerStyle={{gap: 24, paddingHorizontal: tv.safe.horizontal, paddingVertical: 16, flexGrow: 1, justifyContent: "center", alignItems: "flex-start"}}>
                        {profiles.map((p, i) => (
                            <ProfileTile key={p.id} profile={p} busy={busy === p.id} first={i === firstIndex}
                                         onPress={() => pick(p)}/>
                        ))}
                    </ScrollView>
                )}
                {error ? <Text className="text-danger" style={textStyle("body")}>{error}</Text> : null}
            </View>
        </Page>
    );
}
