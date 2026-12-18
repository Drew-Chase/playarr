// The TV's settings kit, for every section of the Settings and Server hub
// (src/server/Hub.tsx). Import from "../kit" (or "../../kit"). Sections never
// use hasTVPreferredFocus on their first draw: the hub shows a section as a
// preview while focus is in its left list, and moves focus in on Right or OK.
export * from "./layout";
export * from "./rows";
export * from "./choice";
export * from "./number";
export * from "./text";
export * from "./phone";
export * from "./list";
export * from "./save";
export * from "./confirm";
export {useHubSection, useReportDirty} from "../context";
export type {TvSection} from "../types";
export {errorText, useDraft} from "@playarr/app-native";
