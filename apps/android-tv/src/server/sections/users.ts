// The hub's Users group: users with their roles, exceptions and library
// sharing, roles, and the audit log, as the phone's src/server/users.tsx and
// the web's Server area have them (keys users, roles and audit; all need
// users.manage). The screens are in src/server/users/.
import type {TvSection} from "../types";
import Users from "../users/users";
import Roles from "../users/roles";
import Audit from "../users/audit";

export const usersSections: TvSection[] = [
    {key: "users", title: "Users", icon: "mdi:account-multiple-outline", group: "Users", permission: "users.manage", Component: Users,
        description: "Everyone who can sign in, their roles, exceptions and the libraries Plex shares with them."},
    {key: "roles", title: "Roles", icon: "mdi:shield-account-outline", group: "Users", permission: "users.manage", Component: Roles,
        description: "What each kind of person may do. Preset roles can be copied; your own can be changed."},
    {key: "audit", title: "Audit log", icon: "mdi:clipboard-text-clock-outline", group: "Users", permission: "users.manage", Component: Audit,
        description: "What people did with their permissions, newest first."},
];
