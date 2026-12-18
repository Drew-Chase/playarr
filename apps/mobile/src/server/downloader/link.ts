// Opening the indexer search for a title, as the web's item menu does with
// plexIndexerSearchPath: the query (IDs where the item has them, else the
// title) travels as the route's parameters (indexerSearchParams in
// @playarr/app-native).
import {useRouter} from "expo-router";
import type {PlexMediaItem} from "@playarr/core";
import {indexerSearchParams} from "@playarr/app-native";

/** Opens Server › Indexer search prefilled for an item. */
export function useOpenIndexerSearch() {
    const router = useRouter();
    return (item: PlexMediaItem) => router.push({pathname: "/status/[section]", params: {section: "indexer-search", ...indexerSearchParams(item)}});
}
