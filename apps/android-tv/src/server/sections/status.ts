// The hub's Status group: what is playing now and how the server is doing,
// the phone's Now playing and Status tabs (apps/mobile/app/server.tsx) and
// its Status sections (apps/mobile/src/server/status.tsx), with the web's
// keys, so "Edit on your phone" and ?section= open the same page. The web's
// Resources page is "status" here, as the phone calls it.
import type {TvSection} from "../types";
import NowPlaying from "../status/nowPlaying";
import Status from "../status/status";
import {Optimized, Tasks} from "../status/tasks";
import {Statistics, WatchHistory} from "../status/history";
import ArrSystem from "../status/arrSystem";
import {Backups, Updates} from "../status/updates";
import Logs from "../status/logs";

export const statusSections: TvSection[] = [
    {key: "now-playing", title: "Now playing", icon: "mdi:play-circle-outline", group: "Status", permission: "dashboard.view", Component: NowPlaying,
        description: "Streams on your Plex server: who watches what, on which device, and how it reaches them."},
    {key: "status", title: "Status", icon: "mdi:chart-line", group: "Status", permission: "dashboard.view", Component: Status, webPath: "/server/resources",
        description: "Whether Plex, Sonarr, Radarr and the download clients answer, and Playarr's machine and disks."},
    {key: "tasks", title: "Background tasks", icon: "mdi:cog-sync-outline", group: "Status", permission: "libraries.manage", Component: Tasks,
        description: "What Playarr and Plex are doing in the background, when their jobs run next, and running them now."},
    {key: "optimized", title: "Optimized versions", icon: "mdi:movie-cog-outline", group: "Status", permission: "libraries.manage", Component: Optimized,
        description: "Copies Plex makes ahead of time so videos play without converting."},
    {key: "watch-history", title: "Watch history", icon: "mdi:play-box-multiple-outline", group: "Status", permission: "dashboard.view", Component: WatchHistory,
        description: "Who watched what, when and on which device."},
    {key: "statistics", title: "Statistics", icon: "mdi:chart-box-outline", group: "Status", permission: "dashboard.view", Component: Statistics,
        description: "What gets watched, by whom and when."},
    {key: "arr-system", title: "Sonarr & Radarr", icon: "mdi:heart-pulse", group: "Status", permission: "arr.manage", Component: ArrSystem,
        description: "Health checks, disk space and scheduled tasks of Sonarr and Radarr."},
    {key: "updates", title: "Updates", icon: "mdi:update", group: "Status", permission: "settings.manage", Component: Updates,
        description: "New versions of Playarr and Plex Media Server, what they change, and installing them."},
    {key: "backups", title: "Backups", icon: "mdi:archive-arrow-down-outline", group: "Status", permission: "settings.manage", Component: Backups,
        description: "Back up Playarr's settings and database by hand or on a schedule, and restore one."},
    {key: "logs", title: "Logs", icon: "mdi:text-box-search-outline", group: "Status", permission: "settings.manage", Component: Logs,
        description: "What Playarr and Plex wrote down, by level."},
];
