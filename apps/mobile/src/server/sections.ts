// Every section of the Server area on the phone, in More's order. Each module
// owns its own screens; the route is app/status/[section].tsx.
import type {AppSection} from "@playarr/app-native";
import {statusSections} from "./status";
import {arrSections} from "./arr";
import {downloaderSections} from "./downloader";
import {usersSections} from "./users";

export const SERVER_SECTIONS: AppSection[] = [...statusSections, ...arrSections, ...downloaderSections, ...usersSections];
