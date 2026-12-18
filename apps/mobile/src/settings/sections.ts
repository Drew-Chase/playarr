// Every section of Settings on the phone, in More's order. Each module owns
// its own screens; the route is app/settings/[section].tsx.
import type {AppSection} from "@playarr/app-native";
import {clientsSections} from "./clients";
import {personalSections} from "./personal";
import {servicesSections} from "./services";

export const SETTINGS_SECTIONS: AppSection[] = [...personalSections, ...servicesSections, ...clientsSections];
