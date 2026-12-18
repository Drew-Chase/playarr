// Settings sections: services. Listed in src/settings/sections.ts. The same
// keys and permissions as the web's Settings group (apps/web/src/pages/Server.tsx);
// the server checks them again.
import type {AppSection} from "@playarr/app-native";
import {ArrSection} from "./services/arr";
import {LibrariesSection} from "./services/libraries";
import {PlexSection} from "./services/plex";

const Sonarr = () => <ArrSection key="sonarr" svc="sonarr"/>;
const Radarr = () => <ArrSection key="radarr" svc="radarr"/>;

export const servicesSections: AppSection[] = [
    {key: "libraries", title: "Libraries", icon: "mdi:bookshelf", group: "Settings", permission: "libraries.edit", Component: LibrariesSection},
    {key: "plex", title: "Plex", icon: "mdi:plex", group: "Settings", permission: "settings.manage", Component: PlexSection},
    {key: "sonarr", title: "Sonarr", icon: "mdi:television-classic", group: "Settings", permission: "settings.manage", Component: Sonarr},
    {key: "radarr", title: "Radarr", icon: "mdi:movie-open-outline", group: "Settings", permission: "settings.manage", Component: Radarr},
];
