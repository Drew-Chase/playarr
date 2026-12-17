// Your playlists; each opens its items in order.
import {SafeAreaView} from "react-native-safe-area-context";
import {usePlaylists} from "@playarr/core";
import {Header} from "../src/Header";
import {PlaylistList} from "../src/library/tabs";
import {Empty} from "../src/Page";

export default function Playlists() {
    const {data, isLoading, error} = usePlaylists();
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title="Playlists"/>
            {error ? <Empty title="Can't load playlists" text={(error as Error).message}/>
                : <PlaylistList playlists={data ?? []} isLoading={isLoading} emptyText="Add titles to a playlist from their menu."/>}
        </SafeAreaView>
    );
}
