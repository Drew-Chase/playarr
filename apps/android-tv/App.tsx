// Playarr on Android TV and Google TV. For now a 10-foot home screen of
// sample titles built from the shared kit, so D-pad focus (the green ring and
// lift from @playarr/ui-native) can be checked on the TV emulator.
// Setting up by QR code and real data come in later roadmap items.
import {ScrollView, Text, View} from "react-native";
import {StatusBar} from "expo-status-bar";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {Button, Chip, EpisodeCard, HubRow, Icon, PosterCard, Toaster, toast} from "@playarr/ui-native";
import {colors} from "@playarr/theme";

const queryClient = new QueryClient({defaultOptions: {queries: {staleTime: 30_000, retry: 1}}});

const MOVIES = [
    {id: "1", title: "The Long Night", year: 2024, progress: 0.42},
    {id: "2", title: "Harbor Lights", year: 2021, watched: true},
    {id: "3", title: "Northbound", year: 2019},
    {id: "4", title: "Paper Moons", year: 2023, progress: 0.8},
    {id: "5", title: "Glass Garden", year: 2022},
    {id: "6", title: "Quiet Hours", year: 2020},
    {id: "7", title: "Saltwater", year: 2018},
];
const EPISODES = [
    {id: "e1", show: "Quiet Coast", season: 1, episode: 2, title: "Low Tide", progress: 0.3},
    {id: "e2", show: "Signal Fire", season: 3, episode: 7, title: "Embers", progress: 0.65},
    {id: "e3", show: "The Orchard", season: 2, episode: 1, title: "Planting"},
    {id: "e4", show: "Night Shift", season: 1, episode: 9, title: "Overtime", progress: 0.1},
];

function Hero() {
    return (
        <View className="gap-4 px-12 pt-10" style={{maxWidth: 760}}>
            <View className="flex-row items-center gap-3">
                <Icon icon="mdi:play-circle" size={34} color={colors.primary.DEFAULT}/>
                <Text className="text-foreground text-3xl font-bold">Playarr</Text>
            </View>
            <Text className="text-foreground text-5xl font-bold">The Long Night</Text>
            <View className="flex-row gap-2">
                <Chip>2024</Chip>
                <Chip>PG-13</Chip>
                <Chip color="primary" icon="mdi:check">4K</Chip>
            </View>
            <Text className="text-default-500 text-lg" numberOfLines={3}>
                A lighthouse keeper on a remote island counts the hours until the supply boat that never comes.
            </Text>
            <View className="flex-row gap-3">
                <Button color="primary" size="lg" icon="mdi:play" hasTVPreferredFocus onPress={() => toast("Play")}>Resume</Button>
                <Button variant="flat" size="lg" icon="mdi:information-outline" onPress={() => toast("Details")}>Details</Button>
                <Button variant="flat" size="lg" icon="mdi:playlist-plus" onPress={() => toast.success("Added to your watchlist")}>Watchlist</Button>
            </View>
        </View>
    );
}

export default function App() {
    return (
        <QueryClientProvider client={queryClient}>
            <View className="flex-1 bg-background dark">
                <StatusBar hidden/>
                <ScrollView contentContainerClassName="gap-10 pb-16">
                    <Hero/>
                    <HubRow inset={48} title="Continue Watching" items={EPISODES} keyOf={e => e.id}
                            renderItem={e => <EpisodeCard {...e} width={300} onPress={() => toast(`Play ${e.show}`)}/>}/>
                    <HubRow inset={48} title="Recently Added Movies" items={MOVIES} keyOf={m => m.id}
                            renderItem={m => <PosterCard title={m.title} subtitle={String(m.year)} progress={m.progress}
                                                         watched={m.watched} width={180} onPress={() => toast(m.title)}/>}/>
                </ScrollView>
                <Toaster/>
            </View>
        </QueryClientProvider>
    );
}
