// Server sections: Playarr's own downloader and indexers, in the Downloads
// group as on the web (apps/web/src/pages/Server.tsx), with the same keys and
// permissions. Listed in src/server/sections.ts; each screen is in ./downloader/.
import type {AppSection} from "@playarr/app-native";
import {Downloader} from "./downloader/Downloader";
import {HeaderIndex} from "./downloader/HeaderIndex";
import {IndexerSearch} from "./downloader/IndexerSearch";
import {IndexerStats} from "./downloader/IndexerStats";

export const downloaderSections: AppSection[] = [
    {key: "downloader", title: "Downloader", icon: "mdi:newspaper-variant-outline", group: "Downloads", permission: "activity.view", Component: Downloader},
    {key: "indexer-search", title: "Indexer search", icon: "mdi:database-search-outline", group: "Downloads", permission: "indexers.search", Component: IndexerSearch},
    {key: "indexer-stats", title: "Indexer statistics", icon: "mdi:chart-timeline-variant", group: "Downloads", permission: "indexers.search", Component: IndexerStats},
    {key: "header-index", title: "Header indexing", icon: "mdi:forum-outline", group: "Downloads", permission: "settings.manage", Component: HeaderIndex},
];
