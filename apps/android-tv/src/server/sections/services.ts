// The hub's Settings group, first half: libraries and the Plex, Sonarr and
// Radarr connections and settings (the phone's src/settings/services.tsx),
// with the web's keys, so Edit on your phone opens /server/<key>. The
// permissions are the web's; the server checks them again.
import type {TvSection} from "../types";
import {RadarrSection, SonarrSection} from "../services/arr";
import Libraries from "../services/libraries";
import Plex from "../services/plex";

export const servicesSections: TvSection[] = [
    {key: "libraries", title: "Libraries", icon: "mdi:bookshelf", group: "Settings", permission: "libraries.edit", Component: Libraries,
        description: "The Plex server's libraries and their folders, the rows Plex recommends, and maintenance."},
    {key: "plex", title: "Plex", icon: "mdi:plex", group: "Settings", permission: "settings.manage", Component: Plex,
        description: "Where Playarr reaches Plex, and the server's own settings."},
    {key: "sonarr", title: "Sonarr", icon: "mdi:television-classic", group: "Settings", permission: "settings.manage", Component: SonarrSection,
        description: "Where Playarr reaches Sonarr, and everything in Sonarr's settings Playarr can change."},
    {key: "radarr", title: "Radarr", icon: "mdi:movie-open-outline", group: "Settings", permission: "settings.manage", Component: RadarrSection,
        description: "Where Playarr reaches Radarr, and everything in Radarr's settings Playarr can change."},
];
