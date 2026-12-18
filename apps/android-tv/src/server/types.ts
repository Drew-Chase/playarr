// A section of the TV's Settings and Server hub (Hub.tsx): an AppSection from
// @playarr/app-native, which the hub filters with sectionAllowed and groups
// with groupSections, plus what the TV shows about it.
import type {AppSection} from "@playarr/app-native";

export interface TvSection extends AppSection {
    /** One line under the section's title (SectionPage shows it unless given its own). */
    description?: string;
    /**
     * The web page with the same settings, for "Edit on your phone" (a QR code
     * of the server's address + this path). Defaults to `/server/<key>`, the
     * web's Server area.
     */
    webPath?: string;
}
