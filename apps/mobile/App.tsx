// The apps' starting point. For now it shows Playarr's native kit with sample
// titles and checks a server's address, so the look can be checked on a
// phone, a TV and in the browser (pnpm --filter @playarr/mobile web).
import {useState} from "react";
import {ScrollView, Text, View} from "react-native";
import {StatusBar} from "expo-status-bar";
import {SafeAreaProvider, SafeAreaView} from "react-native-safe-area-context";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {apiFetch, configureCore} from "@playarr/core";
import {
    Button, Card, Chip, EpisodeCard, HubRow, Icon, Input, PosterCard, Sheet, Skeleton, Tabs, Toaster, toast,
} from "@playarr/ui-native";

const queryClient = new QueryClient({defaultOptions: {queries: {staleTime: 30_000, retry: 1}}});

const MOVIES = [
    {id: "1", title: "The Long Night", year: 2024, progress: 0.42},
    {id: "2", title: "Harbor Lights", year: 2021, watched: true},
    {id: "3", title: "Northbound", year: 2019},
    {id: "4", title: "Paper Moons", year: 2023, progress: 0.8},
    {id: "5", title: "Glass Garden", year: 2022},
];
const EPISODES = [
    {id: "e1", show: "Quiet Coast", season: 1, episode: 2, title: "Low Tide", progress: 0.3},
    {id: "e2", show: "Signal Fire", season: 3, episode: 7, title: "Embers", progress: 0.65},
    {id: "e3", show: "The Orchard", season: 2, episode: 1, title: "Planting"},
];

function ServerCheck() {
    const [address, setAddress] = useState("http://localhost:8080");
    const [checking, setChecking] = useState(false);
    const check = async () => {
        setChecking(true);
        configureCore({baseUrl: address.replace(/\/+$/, "")});
        try {
            const res = await apiFetch("/api/health");
            if (res.ok) toast.success("Playarr is reachable");
            else toast.error(`The server answered ${res.status}`);
        } catch {
            toast.error("Can't reach that address");
        } finally {
            setChecking(false);
        }
    };
    return (
        <Card title="Server" description="The address of your Playarr server">
            <Input value={address} onChangeText={setAddress} autoCapitalize="none" autoCorrect={false}
                   keyboardType="url" placeholder="http://192.168.1.10:3698"/>
            <View className="flex-row gap-2">
                <Button color="primary" icon="mdi:lan-connect" isLoading={checking} onPress={check}>Check</Button>
            </View>
        </Card>
    );
}

function Showcase() {
    const [tab, setTab] = useState("all");
    const [sheet, setSheet] = useState(false);
    return (
        <ScrollView className="flex-1" contentContainerClassName="gap-8 py-6">
            <View className="flex-row items-center gap-2 px-4">
                <Icon icon="mdi:play-circle" size={28} color="#1ce783"/>
                <Text className="text-foreground text-2xl font-bold">Playarr</Text>
            </View>

            <View className="px-4">
                <Tabs selected={tab} onChange={setTab} tabs={[
                    {key: "all", title: "All"}, {key: "movies", title: "Movies"}, {key: "shows", title: "Shows"},
                ]}/>
            </View>

            <HubRow title="Continue Watching" items={EPISODES} keyOf={e => e.id} onSeeAll={() => toast("See all")}
                    renderItem={e => <EpisodeCard {...e} onPress={() => toast(`Play ${e.show}`)}/>}/>

            <HubRow title="Recently Added Movies" items={MOVIES} keyOf={m => m.id}
                    renderItem={m => <PosterCard title={m.title} subtitle={String(m.year)} progress={m.progress}
                                                 watched={m.watched} onPress={() => toast(m.title)}/>}/>

            <View className="gap-3 px-4">
                <Text className="text-foreground text-lg font-bold">Loading</Text>
                <View className="flex-row gap-3">
                    <Skeleton width={134} height={201}/>
                    <Skeleton width={134} height={201}/>
                </View>
            </View>

            <View className="gap-4 px-4">
                <ServerCheck/>
                <Card title="Buttons and chips">
                    <View className="flex-row flex-wrap gap-2">
                        <Button color="primary" icon="mdi:play" hasTVPreferredFocus>Play</Button>
                        <Button variant="flat" icon="mdi:playlist-plus">Watchlist</Button>
                        <Button variant="flat" color="danger" icon="mdi:delete">Delete</Button>
                        <Button variant="light" pill icon="mdi:dots-vertical" accessibilityLabel="More"/>
                        <Button isDisabled>Disabled</Button>
                    </View>
                    <View className="flex-row flex-wrap gap-2">
                        <Chip color="primary" icon="mdi:check">Available</Chip>
                        <Chip color="warning">Requested</Chip>
                        <Chip color="danger">Missing</Chip>
                        <Chip>4K</Chip>
                    </View>
                    <View className="flex-row gap-2">
                        <Button size="sm" onPress={() => setSheet(true)}>Open sheet</Button>
                        <Button size="sm" variant="flat" onPress={() => toast.error("Something went wrong")}>Error toast</Button>
                    </View>
                </Card>
            </View>

            <Sheet isOpen={sheet} onClose={() => setSheet(false)} title="Mark as watched?"
                   actions={<>
                       <Button variant="light" onPress={() => setSheet(false)}>Cancel</Button>
                       <Button color="primary" onPress={() => {
                           setSheet(false);
                           toast.success("Marked as watched");
                       }}>Mark watched</Button>
                   </>}>
                <Text className="text-default-500 text-sm">This clears the saved position.</Text>
            </Sheet>
        </ScrollView>
    );
}

export default function App() {
    return (
        <QueryClientProvider client={queryClient}>
            <SafeAreaProvider>
                <SafeAreaView className="flex-1 bg-background dark">
                    <StatusBar style="light"/>
                    <Showcase/>
                    <Toaster/>
                </SafeAreaView>
            </SafeAreaProvider>
        </QueryClientProvider>
    );
}
