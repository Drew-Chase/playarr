import {api} from "@playarr/core";

/** One of the Plex Media Server's own settings. */
export interface PlexServerSetting {
    id: string;
    label: string;
    summary: string;
    type: "bool" | "int" | "double" | "text";
    value: unknown;
    default: unknown;
    group: string;
    advanced: boolean;
    options: { value: string; label: string }[];
}

/** A download client's setting, as the backend normalises it. */
export interface ClientSetting {
    key: string;
    label: string;
    kind: "bool" | "number" | "text" | "select";
    value: unknown;
    options?: [string, string][];
}

export interface ClientSettings {
    name: string;
    type: string;
    sections: { title: string; settings: ClientSetting[] }[];
}

/** A Sonarr or Radarr provider field (indexers, download clients and the rest). */
export interface ArrField {
    order?: number;
    name: string;
    label?: string;
    helpText?: string;
    helpLink?: string;
    value?: unknown;
    type: string;
    advanced?: boolean;
    hidden?: string;
    privacy?: string;
    unit?: string;
    selectOptions?: { value: number | string; name: string; hint?: string; order?: number }[];
}

export interface ArrProvider {
    id?: number;
    name: string;
    implementation: string;
    implementationName?: string;
    configContract?: string;
    infoLink?: string;
    tags?: number[];
    fields: ArrField[];
    presets?: ArrProvider[];
    [key: string]: unknown;
}

export type ArrService = "sonarr" | "radarr";

/** Whether the Plex server is reachable from outside (`GET /api/plex/settings/remote-access`). */
export interface PlexRemoteAccess {
    signed_in: boolean;
    /** Plex's word for it: mapped, unknown, failed, waiting… */
    mapping_state: string;
    mapping_error: string | null;
    public_address: string | null;
    public_port: number | null;
    private_address: string | null;
    private_port: number | null;
}

export const serverSettingsApi = {
    plex: () => api.get<PlexServerSetting[]>("/plex/settings"),
    plexRemoteAccess: () => api.get<PlexRemoteAccess>("/plex/settings/remote-access"),
    savePlex: (changes: Record<string, unknown>) => api.put<{ success: boolean }>("/plex/settings", changes),

    client: (index: number) => api.get<ClientSettings>(`/downloads/clients/${index}/settings`),
    saveClient: (index: number, changes: Record<string, unknown>) =>
        api.put<{ success: boolean }>(`/downloads/clients/${index}/settings`, {changes}),

    arrGet: <T>(svc: ArrService, path: string) => api.get<T>(`/${svc}/settings/${path}`),
    arrPost: <T>(svc: ArrService, path: string, body: unknown) => api.post<T>(`/${svc}/settings/${path}`, body),
    arrPut: <T>(svc: ArrService, path: string, body: unknown) => api.put<T>(`/${svc}/settings/${path}`, body),
    arrDelete: (svc: ArrService, path: string) => api.delete<{ success: boolean }>(`/${svc}/settings/${path}`),
};
