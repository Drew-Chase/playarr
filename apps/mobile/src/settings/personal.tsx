// Settings sections: personal. Listed in src/settings/sections.ts. Each is
// about the person signed in: what they see, how videos start, and which
// apps are signed in, and how Home looks on this phone (Appearance). Same keys as the web's "Your account" and "This browser".
import type {AppSection} from "@playarr/app-native";
import Appearance from "./personal/appearance";
import Customize from "./personal/customize";
import Devices from "./personal/devices";
import Languages from "./personal/languages";
import Notifications from "./personal/notifications";
import Playback from "./personal/playback";

export const personalSections: AppSection[] = [
    {key: "customize", title: "Home & navigation", icon: "mdi:view-dashboard-edit-outline", group: "Your account", permission: null, Component: Customize},
    {key: "languages", title: "Languages", icon: "mdi:translate", group: "Your account", permission: null, Component: Languages},
    {key: "devices", title: "Devices", icon: "mdi:devices", group: "Your account", permission: null, Component: Devices},
    // "push", not "notifications": that key is the server's own notification settings (clients.tsx).
    {key: "push", title: "Push notifications", icon: "mdi:bell-ring-outline", group: "Your account", permission: null, Component: Notifications},
    {key: "playback", title: "Playback", icon: "mdi:play-speed", group: "This phone", permission: null, Component: Playback},
    {key: "appearance", title: "Appearance", icon: "mdi:palette-outline", group: "This phone", permission: null, Component: Appearance},
];
