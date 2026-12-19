// The hub's personal sections, about the person signed in and this TV: "Your
// account" (Home & navigation, Languages, Devices) and "This TV" (Playback),
// the web's "Your account" and "This browser". Same keys as the web's.
// Push notifications are left out: a TV gets no push (a parity exception,
// noted on the roadmap), so the web's and the phone's "push" has no entry.
import type {TvSection} from "../types";
import Appearance from "../personal/appearance";
import Customize from "../personal/customize";
import Devices from "../personal/devices";
import Languages from "../personal/languages";
import Playback from "../personal/playback";

export const personalSections: TvSection[] = [
    {key: "customize", title: "Home & navigation", icon: "mdi:view-dashboard-edit-outline", group: "Your account", permission: null, Component: Customize,
        description: "Which libraries the top bar shows and in what order, and the rows of Home. Saved to your account."},
    {key: "languages", title: "Languages", icon: "mdi:translate", group: "Your account", permission: null, Component: Languages,
        description: "The audio and subtitles videos start with. Saved to your account, so every device uses them."},
    {key: "devices", title: "Devices", icon: "mdi:devices", group: "Your account", permission: null, Component: Devices,
        description: "Apps and TVs signed in to Playarr, and how they find this server."},
    {key: "playback", title: "Playback", icon: "mdi:play-speed", group: "This TV", permission: null, Component: Playback,
        description: "How videos start and play on this TV. Kept on this TV only."},
    {key: "appearance", title: "Appearance", icon: "mdi:palette-outline", group: "This TV", permission: null, Component: Appearance,
        description: "How Home and show pages look on this TV: the pictures in Continue Watching, and how seasons and episodes are laid out. Kept on this TV only."},
];
