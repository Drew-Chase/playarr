// Settings sections: the services Playarr talks to for downloads and news,
// in the web's order and with its keys and permissions (apps/web/src/pages/
// Server.tsx, group "Settings"). Listed in src/settings/sections.ts.
import type {AppSection} from "@playarr/app-native";
import DownloadClients from "./clients/DownloadClients";
import DownloaderSettings from "./clients/Downloader";
import Indexers from "./clients/Indexers";
import Notifications from "./clients/Notifications";
import Rss from "./clients/Rss";

export const clientsSections: AppSection[] = [
    {key: "download-clients", title: "Download clients", icon: "mdi:download-network-outline", group: "Settings", permission: "settings.manage",
        Component: DownloadClients},
    {key: "downloader-settings", title: "Downloader", icon: "mdi:newspaper-variant-outline", group: "Settings", permission: "settings.manage",
        Component: DownloaderSettings},
    {key: "notifications", title: "Notifications", icon: "mdi:bell-outline", group: "Settings", permission: "settings.manage",
        Component: Notifications},
    {key: "indexers", title: "Indexers", icon: "mdi:database-cog-outline", group: "Settings", permission: "settings.manage",
        Component: Indexers},
    {key: "rss", title: "RSS rules", icon: "mdi:rss", group: "Settings", permission: "settings.manage", Component: Rss},
];
