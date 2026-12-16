import {api} from "@playarr/core";

export type NotifyService = "discord" | "slack" | "telegram" | "ntfy" | "gotify" | "email" | "webhook";

export interface NotificationTarget {
    id: string;
    name: string;
    enabled: boolean;
    service: NotifyService;
    events: string[];
    /** Empty for a saved Discord, Slack or webhook address: those are secrets. */
    url: string;
    /** Always empty when read; left empty, the saved one stays. */
    secret: string;
    recipient: string;
    username: string;
    sender: string;
    port: number;
    security: "tls" | "starttls" | "none";
    has_url?: boolean;
    has_secret?: boolean;
    last?: { event: string; at: number; error: string | null } | null;
}

export interface NotificationEvent { key: string; group: string; label: string }

export interface NotificationOverview { targets: NotificationTarget[]; events: NotificationEvent[] }

export const notificationApi = {
    get: () => api.get<NotificationOverview>("/notifications"),
    save: (targets: NotificationTarget[]) => api.put<NotificationOverview>("/notifications", targets),
    test: (target: NotificationTarget) => api.post<{ success: boolean }>("/notifications/test", target),
};
