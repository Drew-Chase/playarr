// The hub's Sonarr & Radarr group: the queue, history, blocklist, Missing and
// Cutoff unmet, the library editor, import folders (manual import opens from
// the queue) and Radarr's movie collections, as the phone's
// src/server/arr.tsx and the web's Server area have them, with the web's keys
// and permissions (seeing the activity needs activity.view, changing the
// library arr.manage). The screens are in src/server/arr/.
import type {TvSection} from "../types";
import Queue from "../arr/queue";
import {Blocklist, History} from "../arr/history";
import {Cutoff, Missing} from "../arr/wanted";
import LibraryEditor from "../arr/editor";
import LibraryImport from "../arr/import";
import Collections from "../arr/collections";

const GROUP = "Sonarr & Radarr";

export const arrSections: TvSection[] = [
    {key: "queue", title: "Queue", icon: "mdi:download-outline", group: GROUP, permission: "activity.view", Component: Queue,
        description: "What Sonarr and Radarr grabbed, until it's imported. OK on a download shows what's wrong and what can be done."},
    {key: "history", title: "History", icon: "mdi:history", group: GROUP, permission: "activity.view", Component: History,
        description: "What each one grabbed, imported, renamed, deleted or failed."},
    {key: "blocklist", title: "Blocklist", icon: "mdi:cancel", group: GROUP, permission: "activity.view", Component: Blocklist,
        description: "Releases Sonarr and Radarr won't grab again."},
    {key: "missing", title: "Missing", icon: "mdi:file-question-outline", group: GROUP, permission: "activity.view", Component: Missing,
        description: "Episodes and movies that have aired or come out but have no file."},
    {key: "cutoff", title: "Cutoff unmet", icon: "mdi:arrow-up-bold-circle-outline", group: GROUP, permission: "activity.view", Component: Cutoff,
        description: "Files below the quality their profile wants."},
    {key: "library-editor", title: "Library editor", icon: "mdi:playlist-edit", group: GROUP, permission: "arr.manage", Component: LibraryEditor,
        description: "Tick titles with OK, then edit or delete them together. Season pass switches seasons."},
    {key: "library-import", title: "Import folders", icon: "mdi:folder-arrow-down-outline", group: GROUP, permission: "arr.manage", Component: LibraryImport,
        description: "Add series and movies for folders already in the root folders."},
    {key: "collections", title: "Movie collections", icon: "mdi:movie-roll", group: GROUP, permission: "arr.manage", Component: Collections,
        description: "Radarr's TMDB collections. Monitoring one adds every movie of it."},
];
