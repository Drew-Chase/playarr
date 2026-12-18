// The hub's Downloads group: what the download clients, Sonarr and Radarr are
// downloading (the phone's Downloads tab; the top bar's Downloads button opens
// it through app/downloads.tsx) and Playarr's own downloader and indexers (the
// phone's src/server/downloader.tsx), with the web's keys and permissions.
// The web's Queue, History, Blocklist, Missing and Cutoff pages are in the
// "Sonarr & Radarr" group (sections/arr.ts).
import type {TvSection} from "../types";
import Downloads from "../downloads/downloads";
import Downloader from "../downloads/downloader";
import IndexerSearch from "../downloads/indexerSearch";
import IndexerStats from "../downloads/indexerStats";
import HeaderIndex from "../downloads/headerIndex";

export const downloadsSections: TvSection[] = [
    {key: "downloads", title: "Downloads", icon: "mdi:download", group: "Downloads", permission: "activity.view", Component: Downloads, webPath: "/server/queue",
        description: "What every download client, Sonarr and Radarr are downloading, and what finished lately."},
    {key: "downloader", title: "Downloader", icon: "mdi:newspaper-variant-outline", group: "Downloads", permission: "activity.view", Component: Downloader,
        description: "Playarr's own Usenet downloader: its queue, speed, servers and history."},
    {key: "indexer-search", title: "Indexer search", icon: "mdi:database-search-outline", group: "Downloads", permission: "indexers.search", Component: IndexerSearch,
        description: "Search every indexer at once and send results to the downloader, Sonarr or Radarr."},
    {key: "indexer-stats", title: "Indexer statistics", icon: "mdi:chart-timeline-variant", group: "Downloads", permission: "indexers.search", Component: IndexerStats,
        description: "Queries, grabs, failures and response times of each indexer, its daily limits, and the searches sent to them."},
    {key: "header-index", title: "Header indexing", icon: "mdi:forum-outline", group: "Downloads", permission: "settings.manage", Component: HeaderIndex,
        description: "Playarr's own Usenet index: read newsgroups, put posts together and search what they became."},
];
