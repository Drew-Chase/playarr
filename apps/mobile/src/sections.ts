// One screen of the Server or Settings area, as listed under More. Each area
// collects its sections from a few modules (src/server/sections.ts,
// src/settings/sections.ts), so screens can be added without touching the
// route or the More screen.
import type {ComponentType} from "react";
import type {Permission} from "@playarr/core";

export interface AppSection {
    /** Unique within its area; the route's [section] parameter. */
    key: string;
    title: string;
    /** An `mdi:` icon. */
    icon: string;
    /** The heading it's listed under in More. */
    group: string;
    /** null: anyone signed in may open it. */
    permission: Permission | null;
    Component: ComponentType;
}
