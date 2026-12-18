// Opening the indexer search for a title, as the web's item menu does with
// plexIndexerSearchPath: the query (IDs where the item has them, else the
// title) travels as the route's parameters.
import {useRouter} from "expo-router";
import {plexIndexerSearchPath, type PlexMediaItem} from "@playarr/core";

/** The search's parameters for a Plex item, from the web's link to it. */
export function indexerSearchParams(item: PlexMediaItem): Record<string, string> {
    const query = plexIndexerSearchPath(item as Parameters<typeof plexIndexerSearchPath>[0]).split("?")[1] ?? "";
    const params: Record<string, string> = {};
    for (const pair of query.split("&")) {
        if (!pair) continue;
        const [k, v = ""] = pair.split("=");
        params[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, " "));
    }
    return params;
}

/** Opens Server › Indexer search prefilled for an item. */
export function useOpenIndexerSearch() {
    const router = useRouter();
    return (item: PlexMediaItem) => router.push({pathname: "/status/[section]", params: {section: "indexer-search", ...indexerSearchParams(item)}});
}
