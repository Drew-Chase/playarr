// Server sections: users, roles and the audit log. Listed in src/server/sections.ts.
import type {AppSection} from "@playarr/app-native";
import {AuditSection} from "./users/AuditSection";
import {RolesSection} from "./users/RolesSection";
import {UsersSection} from "./users/UsersSection";

export const usersSections: AppSection[] = [
    {key: "users", title: "Users", icon: "mdi:account-multiple-outline", group: "Users", permission: "users.manage", Component: UsersSection},
    {key: "roles", title: "Roles", icon: "mdi:shield-account-outline", group: "Users", permission: "users.manage", Component: RolesSection},
    {key: "audit", title: "Audit log", icon: "mdi:clipboard-text-clock-outline", group: "Users", permission: "users.manage", Component: AuditSection},
];
