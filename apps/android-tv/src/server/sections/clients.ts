// The hub's Settings group, second half: download clients, the downloader's
// settings, notifications, indexers and RSS rules (the phone's
// src/settings/clients.tsx), with the web's keys, so Edit on your phone opens
// /server/<key>. The server checks settings.manage again.
import type {TvSection} from "../types";
import DownloadClients from "../clients/downloadClients";
import DownloaderSettings from "../clients/downloader";
import Indexers from "../clients/indexers";
import Notifications from "../clients/notifications";
import Rss from "../clients/rss";

export const clientsSections: TvSection[] = [
    {key: "download-clients", title: "Download clients", icon: "mdi:download-network-outline", group: "Settings", permission: "settings.manage",
        Component: DownloadClients, description: "SABnzbd, NZBGet, qBittorrent and Transmission, and each one's own settings."},
    {key: "downloader-settings", title: "Downloader", icon: "mdi:newspaper-variant-outline", group: "Settings", permission: "settings.manage",
        Component: DownloaderSettings, description: "Playarr's own Usenet downloader: folders, news servers, speed, schedule, categories and post-processing."},
    {key: "notifications", title: "Notifications", icon: "mdi:bell-outline", group: "Settings", permission: "settings.manage",
        Component: Notifications, description: "Where Playarr sends messages, and which events each place gets."},
    {key: "indexers", title: "Indexers", icon: "mdi:database-cog-outline", group: "Settings", permission: "settings.manage",
        Component: Indexers, description: "The Newznab indexers Playarr searches, and Playarr as one indexer for Sonarr and Radarr."},
    {key: "rss", title: "RSS rules", icon: "mdi:rss", group: "Settings", permission: "settings.manage",
        Component: Rss, description: "Download new releases from the indexers' feeds by name, category and size."},
];
