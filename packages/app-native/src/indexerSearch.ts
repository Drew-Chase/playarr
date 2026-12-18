// Opening the indexer search for a title, as the web's item menu does with
// plexIndexerSearchPath: the query (IDs where the item has them, else the
// title) travels as the route's parameters. Each app opens its own route.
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
