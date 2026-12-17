// Your whole watchlist, from See all on Home's Watchlist row.
import {SafeAreaView} from "react-native-safe-area-context";
import {Header} from "../src/Header";
import {WatchlistGrid} from "../src/WatchlistGrid";

export default function Watchlist() {
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title="Watchlist"/>
            <WatchlistGrid/>
        </SafeAreaView>
    );
}
