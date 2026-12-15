import {api} from "./api.ts";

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

export const serverSettingsApi = {
    plex: () => api.get<PlexServerSetting[]>("/plex/settings"),
    savePlex: (changes: Record<string, unknown>) => api.put<{ success: boolean }>("/plex/settings", changes),

    client: (index: number) => api.get<ClientSettings>(`/downloads/clients/${index}/settings`),
    saveClient: (index: number, changes: Record<string, unknown>) =>
        api.put<{ success: boolean }>(`/downloads/clients/${index}/settings`, {changes}),

    arrGet: <T>(svc: ArrService, path: string) => api.get<T>(`/${svc}/settings/${path}`),
    arrPost: <T>(svc: ArrService, path: string, body: unknown) => api.post<T>(`/${svc}/settings/${path}`, body),
    arrPut: <T>(svc: ArrService, path: string, body: unknown) => api.put<T>(`/${svc}/settings/${path}`, body),
    arrDelete: (svc: ArrService, path: string) => api.delete<{ success: boolean }>(`/${svc}/settings/${path}`),
};
