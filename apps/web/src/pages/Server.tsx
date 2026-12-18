import {Select, SelectItem, SelectSection, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQuery} from "@tanstack/react-query";
import {Navigate, NavLink, useNavigate, useParams} from "react-router-dom";
import {useNowPlaying} from "../hooks/useArr.ts";
import {api} from "@playarr/core";
import type {Permission, RedactedSettings} from "@playarr/core";
import {useAuth} from "../providers/AuthProvider.tsx";
import Activity, {type ActivityTab} from "./Activity.tsx";
import Users from "./Users.tsx";
import PlexServerSettings from "../components/settings/PlexServerSettings.tsx";
import ArrSettingsPage from "../components/settings/ArrSettingsPage.tsx";
import DownloadClientsPage from "../components/settings/DownloadClientsPage.tsx";
import {MyRequests, RequestQueue} from "../components/requests/RequestsPage.tsx";
import {useRequestSummary} from "../hooks/useRequests.ts";
import LanguageSettings from "../components/settings/LanguageSettings.tsx";
import PlaybackSettings from "../components/settings/PlaybackSettings.tsx";
import LibrariesPage from "../components/settings/LibrariesPage.tsx";
import DownloaderPage from "../components/usenet/DownloaderPage.tsx";
import DownloaderSettingsPage from "../components/usenet/DownloaderSettingsPage.tsx";
import IndexersSettingsPage from "../components/usenet/IndexersSettingsPage.tsx";
import RssPage from "../components/usenet/RssPage.tsx";
import IndexerSearch from "../components/usenet/IndexerSearch.tsx";
import HeaderIndexPage from "../components/usenet/HeaderIndexPage.tsx";
import IndexerStatsPage from "../components/usenet/IndexerStatsPage.tsx";
import LibraryEditor from "../components/arr/LibraryEditor.tsx";
import LibraryImport from "../components/arr/LibraryImport.tsx";
import RadarrCollections from "../components/arr/RadarrCollections.tsx";
import ArrSystem from "../components/arr/ArrSystem.tsx";
import {useArrIssueCount} from "../hooks/useArrSystem.ts";
import WatchHistory from "../components/activity/WatchHistory.tsx";
import PlexTasks from "../components/activity/PlexTasks.tsx";
import NotificationsPage from "../components/settings/NotificationsPage.tsx";
import CustomizePage from "../components/settings/CustomizePage.tsx";
import OptimizedVersions from "../components/activity/OptimizedVersions.tsx";
import LogsPage from "../components/settings/LogsPage.tsx";
import BackupsPage from "../components/settings/BackupsPage.tsx";
import DevicesPage from "../components/settings/DevicesPage.tsx";
import PushNotificationsPage from "../components/settings/PushNotificationsPage.tsx";
import UpdatesPage from "../components/settings/UpdatesPage.tsx";
import {useUpdateCount} from "../hooks/useUpdates.ts";
import WatchStats from "../components/activity/WatchStats.tsx";

type Section = {
    key: string;
    label: string;
    icon: string;
    description: string;
    /** Needed to see the section; none means everyone. */
    permission?: Permission;
    /** Hidden from the shared guest account. */
    noGuests?: boolean;
};

type Group = { title: string; sections: Section[] };

/** The sidebar, top to bottom. Section keys are the last part of the URL. */
const GROUPS: Group[] = [
    {
        title: "Status",
        sections: [
            {key: "now-playing", label: "Now playing", icon: "mdi:play-circle-outline", permission: "dashboard.view",
                description: "Streams on your Plex server and Playarr's watch parties"},
            {key: "resources", label: "Resources", icon: "mdi:chart-line", permission: "dashboard.view",
                description: "CPU, memory, network and disk space of the machines Playarr and Plex run on"},
            {key: "tasks", label: "Background tasks", icon: "mdi:cog-sync-outline", permission: "libraries.manage",
                description: "What Playarr and Plex are doing in the background, when their jobs run next, and running them now"},
            {key: "optimized", label: "Optimized versions", icon: "mdi:movie-cog-outline", permission: "libraries.manage",
                description: "Copies Plex makes ahead of time so videos play without converting"},
            {key: "watch-history", label: "Watch history", icon: "mdi:play-box-multiple-outline", permission: "dashboard.view",
                description: "Who watched what, when and on which device"},
            {key: "statistics", label: "Statistics", icon: "mdi:chart-box-outline", permission: "dashboard.view",
                description: "What gets watched, by whom and when, and how the server and its libraries grow"},
            {key: "arr-system", label: "Sonarr & Radarr", icon: "mdi:heart-pulse", permission: "arr.manage",
                description: "Health checks, disk space, scheduled tasks, backups, updates and logs of Sonarr and Radarr"},
            {key: "updates", label: "Updates", icon: "mdi:update", permission: "settings.manage",
                description: "New versions of Playarr and Plex Media Server, what they change, and installing them"},
            {key: "backups", label: "Backups", icon: "mdi:archive-arrow-down-outline", permission: "settings.manage",
                description: "Back up Playarr settings and database by hand or on a schedule, and restore one"},
            {key: "logs", label: "Logs", icon: "mdi:text-box-search-outline", permission: "settings.manage",
                description: "What Playarr and Plex wrote down: search it, filter it by level, and download it"},
        ],
    },
    {
        title: "Downloads",
        sections: [
            {key: "queue", label: "Queue", icon: "mdi:download-outline", permission: "activity.view",
                description: "What Sonarr and Radarr are downloading now"},
            {key: "history", label: "History", icon: "mdi:history", permission: "activity.view",
                description: "Grabs, imports and failures, newest first"},
            {key: "blocklist", label: "Blocklist", icon: "mdi:cancel", permission: "activity.view",
                description: "Releases Sonarr and Radarr won't grab again"},
            {key: "missing", label: "Missing", icon: "mdi:file-question-outline", permission: "activity.view",
                description: "Monitored episodes and movies that aren't downloaded yet"},
            {key: "cutoff", label: "Cutoff unmet", icon: "mdi:arrow-up-bold-circle-outline", permission: "activity.view",
                description: "Downloads below the quality their profile wants"},
            {key: "library-editor", label: "Library editor", icon: "mdi:playlist-edit", permission: "arr.manage",
                description: "Change or delete many series and movies at once, and choose which seasons are monitored"},
            {key: "library-import", label: "Import folders", icon: "mdi:folder-arrow-down-outline", permission: "arr.manage",
                description: "Add series and movies for folders already in the root folders"},
            {key: "collections", label: "Movie collections", icon: "mdi:movie-roll", permission: "arr.manage",
                description: "Radarr's TMDB collections: monitor one to add all of its movies, and search for the ones without a file"},
            {key: "downloader", label: "Downloader", icon: "mdi:newspaper-variant-outline", permission: "activity.view",
                description: "Playarr's own Usenet downloader: its queue, speed, servers and history"},
            {key: "indexer-search", label: "Indexer search", icon: "mdi:database-search-outline", permission: "indexers.search",
                description: "Search every indexer at once and send results to the downloader, Sonarr or Radarr"},
            {key: "indexer-stats", label: "Indexer statistics", icon: "mdi:chart-timeline-variant", permission: "indexers.search",
                description: "Queries, grabs, failures and response times of each indexer, its daily limits, and the searches sent to them"},
            {key: "header-index", label: "Header indexing", icon: "mdi:forum-outline", permission: "settings.manage",
                description: "Playarr's own Usenet index: read newsgroups, put posts together and search what they became"},
        ],
    },
    {
        title: "Requests",
        sections: [
            {key: "requests", label: "Requests", icon: "mdi:inbox-arrow-down-outline", permission: "requests.manage",
                description: "Movies and shows people have asked for. Approved ones go to Radarr and Sonarr"},
            {key: "my-requests", label: "My requests", icon: "mdi:movie-plus-outline", permission: "arr.request",
                description: "What you asked for, and what became of it"},
        ],
    },
    {
        title: "Users",
        sections: [
            {key: "users", label: "Users", icon: "mdi:account-multiple-outline", permission: "users.manage",
                description: "Who can use Playarr, their role and their access. The server owner can always do everything."},
            {key: "roles", label: "Roles", icon: "mdi:shield-account-outline", permission: "users.manage",
                description: "What each role may do"},
            {key: "audit", label: "Audit log", icon: "mdi:clipboard-text-clock-outline", permission: "users.manage",
                description: "Every change made in Playarr, newest first"},
        ],
    },
    {
        title: "Settings",
        sections: [
            {key: "libraries", label: "Libraries", icon: "mdi:bookshelf", permission: "libraries.edit",
                description: "Add, change and remove the Plex server's libraries"},
            {key: "plex", label: "Plex", icon: "mdi:plex", permission: "settings.manage",
                description: "The connection to Plex and the Plex Media Server's own settings"},
            {key: "sonarr", label: "Sonarr", icon: "mdi:television-classic", permission: "settings.manage",
                description: "Sonarr's connection and settings: media management, profiles, indexers, clients and more"},
            {key: "radarr", label: "Radarr", icon: "mdi:movie-open-outline", permission: "settings.manage",
                description: "Radarr's connection and settings: media management, profiles, indexers, clients and more"},
            {key: "download-clients", label: "Download clients", icon: "mdi:download-network-outline", permission: "settings.manage",
                description: "SABnzbd, NZBGet, qBittorrent and Transmission, and each client's own settings"},
            {key: "downloader-settings", label: "Downloader", icon: "mdi:newspaper-variant-outline", permission: "settings.manage",
                description: "News servers, categories, folders and post-processing for Playarr's own downloader"},
            {key: "notifications", label: "Notifications", icon: "mdi:bell-outline", permission: "settings.manage",
                description: "Tell people and other programs what happens, through Discord, Slack, Telegram, ntfy, Gotify, email or a webhook"},
            {key: "indexers", label: "Indexers", icon: "mdi:database-cog-outline", permission: "settings.manage",
                description: "The Newznab indexers searched from Playarr, and through it by Sonarr and Radarr"},
            {key: "rss", label: "RSS rules", icon: "mdi:rss", permission: "settings.manage",
                description: "Download new releases from the indexers as they appear, by name, category and size"},
        ],
    },
    {
        title: "Your account",
        sections: [
            {key: "customize", label: "Home & navigation", icon: "mdi:view-dashboard-edit-outline",
                description: "Arrange your libraries and Home rows. Saved to your account, so it follows you to every browser"},
            {key: "languages", label: "Languages", icon: "mdi:translate",
                description: "The audio and subtitles videos start with. Saved to your account, so it follows you to every browser"},
            {key: "devices", label: "Devices", icon: "mdi:devices",
                description: "Apps and TVs signed in to your account. Pair a TV, or sign one out"},
            {key: "push", label: "Push notifications", icon: "mdi:bell-ring-outline", noGuests: true,
                description: "What the Playarr app on your phones tells you about. Saved to your account"},
        ],
    },
    {
        title: "This browser",
        sections: [
            {key: "playback", label: "Playback", icon: "mdi:play-speed",
                description: "Player preferences, saved in this browser only"},
        ],
    },
];

const ACTIVITY: Record<string, ActivityTab> = {
    "now-playing": "watching", resources: "server", queue: "queue", history: "history", blocklist: "blocklist", missing: "missing", cutoff: "cutoff",
};

/** The sections a user may open, grouped, leaving out empty groups. */
function useSections(): Group[] {
    const {can, isGuest} = useAuth();
    return GROUPS
        .map(g => ({...g, sections: g.sections.filter(s => (!s.permission || can(s.permission)) && !(s.noGuests && isGuest))}))
        .filter(g => g.sections.length > 0);
}

/** Path of the first section the user can open, for links into the area. */
export function useServerHome(): string {
    const groups = useSections();
    return `/server/${groups[0]?.sections[0]?.key ?? "playback"}`;
}

function ServiceSettings({service}: { service: string }) {
    const {data: settings, isLoading, refetch} = useQuery({
        queryKey: ["settings"],
        queryFn: () => api.get<RedactedSettings>("/settings"),
    });
    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    const onSaved = () => void refetch();
    if (service === "plex") return <PlexServerSettings connection={settings?.plex} onSaved={onSaved}/>;
    if (service === "sonarr" || service === "radarr") {
        return <ArrSettingsPage key={service} svc={service} connection={settings?.[service]} onSaved={onSaved}/>;
    }
    return <DownloadClientsPage clients={settings?.download_clients} onSaved={onSaved}/>;
}

function SectionContent({section}: { section: string }) {
    if (ACTIVITY[section]) return <Activity tab={ACTIVITY[section]}/>;
    if (section === "users" || section === "roles" || section === "audit") return <Users tab={section}/>;
    if (section === "playback") return <div className="max-w-2xl"><PlaybackSettings/></div>;
    if (section === "libraries") return <LibrariesPage/>;
    if (section === "watch-history") return <WatchHistory/>;
    if (section === "tasks") return <PlexTasks/>;
    if (section === "customize") return <CustomizePage/>;
    if (section === "requests") return <RequestQueue/>;
    if (section === "my-requests") return <MyRequests/>;
    if (section === "languages") return <LanguageSettings/>;
    if (section === "statistics") return <WatchStats/>;
    if (section === "library-editor") return <LibraryEditor/>;
    if (section === "library-import") return <LibraryImport/>;
    if (section === "collections") return <RadarrCollections/>;
    if (section === "indexer-stats") return <IndexerStatsPage/>;
    if (section === "header-index") return <HeaderIndexPage/>;
    if (section === "arr-system") return <ArrSystem/>;
    if (section === "downloader") return <DownloaderPage/>;
    if (section === "indexer-search") return <IndexerSearch/>;
    if (section === "downloader-settings") return <DownloaderSettingsPage/>;
    if (section === "notifications") return <NotificationsPage/>;
    if (section === "optimized") return <OptimizedVersions/>;
    if (section === "logs") return <LogsPage/>;
    if (section === "backups") return <BackupsPage/>;
    if (section === "devices") return <DevicesPage/>;
    if (section === "push") return <PushNotificationsPage/>;
    if (section === "updates") return <UpdatesPage/>;
    if (section === "rss") return <RssPage/>;
    if (section === "indexers") return <IndexersSettingsPage/>;
    return <ServiceSettings key={section} service={section}/>;
}

function SidebarLink({section, count}: { section: Section; count?: number }) {
    return (
        <NavLink to={`/server/${section.key}`} replace
                 className={({isActive}) => `relative flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                     isActive ? "bg-white/10 text-foreground font-medium" : "text-default-500 hover:text-foreground hover:bg-white/5"}`}>
            {({isActive}) => (
                <>
                    {isActive && <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-primary"/>}
                    <Icon icon={section.icon} width="18" className={isActive ? "text-primary" : undefined}/>
                    <span className="flex-1 truncate">{section.label}</span>
                    {!!count && (
                        <span className="inline-flex items-center justify-center h-5 min-w-5 px-1.5 rounded-full bg-primary/15 text-primary text-xs font-semibold leading-none tabular-nums"
                              aria-label={String(count)}>{count}</span>
                    )}
                </>
            )}
        </NavLink>
    );
}

/**
 * The Server area, laid out like Plex's server settings: a sidebar of
 * sections grouped under headers, and the open section beside it. Each
 * section shows only to users whose role allows it.
 */
export default function Server() {
    const {section} = useParams();
    const navigate = useNavigate();
    const {can, isLoading} = useAuth();
    const groups = useSections();
    const {data: sessions} = useNowPlaying(can("dashboard.view"));
    const watching = sessions?.length ?? 0;
    const waiting = useRequestSummary().data?.pending;
    const counts: Record<string, number | undefined> = {"now-playing": watching, requests: waiting, updates: useUpdateCount(), "arr-system": useArrIssueCount()};

    if (isLoading) return <div className="flex justify-center pt-40"><Spinner/></div>;
    const all = groups.flatMap(g => g.sections);
    const current = all.find(s => s.key === section);
    if (!current) return <Navigate to={`/server/${all[0]?.key ?? "playback"}`} replace/>;

    return (
        <div className="w-full max-w-[1600px] mx-auto px-6 md:px-10 pt-24 pb-12 flex gap-8">
            <aside className="hidden md:block w-56 shrink-0">
                {/* Scrolls by itself when it's taller than the window, scrollbar hidden */}
                <nav aria-label="Server" className="sticky top-40 flex flex-col gap-5 max-h-[calc(100vh-11rem)] overflow-y-auto overscroll-contain scrollbar-hide pb-4">
                    {groups.map(g => (
                        <div key={g.title}>
                            <p className="px-3 mb-1 text-xs font-semibold uppercase tracking-wider text-default-400">{g.title}</p>
                            <div className="flex flex-col gap-0.5">
                                {g.sections.map(s => <SidebarLink key={s.key} section={s} count={counts[s.key]}/>)}
                            </div>
                        </div>
                    ))}
                </nav>
            </aside>

            <main className="flex-1 min-w-0">
                <Select aria-label="Section" className="md:hidden mb-5" size="sm" selectedKeys={[current.key]}
                        startContent={<Icon icon={current.icon} width="18"/>}
                        onSelectionChange={keys => {
                            const next = Array.from(keys)[0];
                            if (next) navigate(`/server/${next}`, {replace: true});
                        }}>
                    {groups.map(g => (
                        <SelectSection key={g.title} title={g.title}>
                            {g.sections.map(s => <SelectItem key={s.key} startContent={<Icon icon={s.icon} width="18"/>}>{s.label}</SelectItem>)}
                        </SelectSection>
                    ))}
                </Select>
                <div className="mb-6">
                    <h1 className="text-2xl font-bold">{current.label}</h1>
                    <p className="text-sm text-default-500 mt-0.5">{current.description}</p>
                </div>
                <SectionContent key={current.key} section={current.key}/>
            </main>
        </div>
    );
}
