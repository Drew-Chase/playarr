// Server sections: Sonarr and Radarr in the Downloads group, with the web's
// keys and permissions (apps/web/src/pages/Server.tsx). Listed in
// src/server/sections.ts; the screens live in src/server/arr/.
import type {AppSection} from "@playarr/app-native";
import {Blocklist, Cutoff, History, Missing, Queue} from "./arr/activity";
import {RadarrCollections} from "./arr/collections";
import {LibraryEditor} from "./arr/editor";
import {LibraryImport} from "./arr/import";

const GROUP = "Downloads";

export const arrSections: AppSection[] = [
    {key: "queue", title: "Queue", icon: "mdi:download-outline", group: GROUP, permission: "activity.view", Component: Queue},
    {key: "history", title: "History", icon: "mdi:history", group: GROUP, permission: "activity.view", Component: History},
    {key: "blocklist", title: "Blocklist", icon: "mdi:cancel", group: GROUP, permission: "activity.view", Component: Blocklist},
    {key: "missing", title: "Missing", icon: "mdi:file-question-outline", group: GROUP, permission: "activity.view", Component: Missing},
    {key: "cutoff", title: "Cutoff unmet", icon: "mdi:arrow-up-bold-circle-outline", group: GROUP, permission: "activity.view", Component: Cutoff},
    {key: "library-editor", title: "Library editor", icon: "mdi:playlist-edit", group: GROUP, permission: "arr.manage", Component: LibraryEditor},
    {key: "library-import", title: "Import folders", icon: "mdi:folder-arrow-down-outline", group: GROUP, permission: "arr.manage", Component: LibraryImport},
    {key: "collections", title: "Movie collections", icon: "mdi:movie-roll", group: GROUP, permission: "arr.manage", Component: RadarrCollections},
];
