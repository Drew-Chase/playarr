// One screen of the Server or Settings area. Each app collects its sections
// from a few modules (on the phone src/server/sections.ts and
// src/settings/sections.ts), so screens can be added without touching the
// route or the list of them; the lists are filtered and grouped here.
import type {ComponentType} from "react";
import type {Permission} from "@playarr/core";

export interface AppSection {
    /** Unique within its area; the route's [section] parameter. */
    key: string;
    title: string;
    /** An `mdi:` icon. */
    icon: string;
    /** The heading it's listed under. */
    group: string;
    /** null: anyone signed in may open it. */
    permission: Permission | null;
    Component: ComponentType;
}

/** Whether the signed-in user may open a section, with useCan()'s check. */
export function sectionAllowed(section: AppSection, can: (permission: string) => boolean): boolean {
    return section.permission === null || can(section.permission);
}

/** Sections by their group, in the order the groups first appear. */
export function groupSections<S extends AppSection>(sections: S[]): [string, S[]][] {
    const out = new Map<string, S[]>();
    for (const s of sections) out.set(s.group, [...out.get(s.group) ?? [], s]);
    return [...out];
}
