// A movie or show library, opened from the top bar's Movies and TV Shows
// pills (or their menus), a pinned library, or a pinned saved view
// (`view`, the saved view's id). Any other parameters are a view in the web's
// query string form (type, watch, f, any, sort), as on the phone, so a link
// can open a library filtered. Before signing in, a sample library shows the
// same layout with made-up titles.
import type {ReactNode} from "react";
import {View} from "react-native";
import {useLocalSearchParams} from "expo-router";
import {itemTypesFor, useLibraries, usePreferences} from "@playarr/core";
import {fromQuery, useSession} from "@playarr/app-native";
import {Empty} from "../../src/Page";
import {Failed, Loading} from "../../src/ui";
import {LIBRARY_TOP, LibraryScreen} from "../../src/library/LibraryScreen";
import {SampleLibrary} from "../../src/library/SampleLibrary";

const VIEW_KEYS = ["type", "watch", "f", "any", "sort"];

type Params = { key: string; title?: string; view?: string } & Record<string, string | string[] | undefined>;

/** The web's query string for the view the parameters name. */
function paramQuery(params: Params) {
    return VIEW_KEYS.flatMap(k => {
        const v = params[k];
        return (Array.isArray(v) ? v : v != null ? [v] : []).map(x => `${k}=${encodeURIComponent(x)}`);
    }).join("&");
}

function LiveLibrary({params}: { params: Params }) {
    const {key, view: viewId} = params;
    const {data, isLoading, error, refetch} = useLibraries();
    const prefs = usePreferences(!!viewId);
    const library = data?.find(l => l.key === key);
    if (isLoading || (viewId && prefs.isLoading)) return <Frame><Loading/></Frame>;
    if (error) return <Frame><Failed title="Couldn't load your libraries" error={error} onRetry={() => void refetch()}/></Frame>;
    if (!library) {
        return <Frame><Empty icon="mdi:folder-off-outline" title="No library here" text="It may have been removed, or it isn't shared with you."/></Frame>;
    }
    const saved = viewId ? prefs.views.find(v => v.id === viewId && v.sectionId === key) : undefined;
    const types = itemTypesFor(library.type);
    const initial = fromQuery(saved?.query ?? paramQuery(params), types[0].key, types.map(t => t.key));
    // A new library or view is a new screen (the bar pushes one), but the key keeps a reused one honest
    return <LibraryScreen key={`${key}|${viewId ?? ""}`} library={library} initial={initial}/>;
}

function Frame({children}: { children: ReactNode }) {
    return <View className="flex-1 bg-background" style={{paddingTop: LIBRARY_TOP}}>{children}</View>;
}

export default function Library() {
    const params = useLocalSearchParams<Params>();
    const {state} = useSession();
    if (state.status === "signed-in") return <LiveLibrary params={params}/>;
    return <SampleLibrary libraryKey={params.key}/>;
}
