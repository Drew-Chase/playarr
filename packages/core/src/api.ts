/**
 * How this package reaches Playarr. The web UI keeps the defaults (same
 * origin, the session cookie); an app sets its server's address and its
 * device token with `configureCore` before making requests.
 */
export interface CoreConfig {
    /** The API's address without a trailing slash: "/api", or "https://host/api". */
    baseUrl: string;
    /** Device token for apps (sent as `Authorization: Bearer`); the web uses its cookie. */
    token?: () => string | null | undefined;
    /** Whether fetch sends cookies. */
    credentials: RequestCredentials;
    /** Playback session id, one per browser tab or app install, so viewers don't clash. */
    sessionId: string;
    /** Send a request that has to outlive the page or screen, such as stopping playback. */
    beacon?: (url: string, body: string) => void;
}

function randomId(): string {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (c?.randomUUID) return c.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, ch => {
        const r = Math.random() * 16 | 0;
        return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
}

let config: CoreConfig = {baseUrl: "/api", credentials: "same-origin", sessionId: randomId()};

/** Set how requests are made. Call once at startup, before the first request. */
export function configureCore(changes: Partial<CoreConfig>) {
    config = {...config, ...changes};
}

export function coreConfig(): Readonly<CoreConfig> {
    return config;
}

/** The full address of an API path such as "/media/1/bif". */
export function apiUrl(path: string): string {
    return `${config.baseUrl}${path}`;
}

/** The headers that sign a request: the device token in apps, none on the web. */
export function authHeaders(): Record<string, string> {
    const token = config.token?.();
    return token ? {Authorization: `Bearer ${token}`} : {};
}

/** A plain fetch of an API path, signed like every other request. */
export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(apiUrl(path), {
        ...init,
        credentials: config.credentials,
        headers: {...authHeaders(), ...(init.headers as Record<string, string> | undefined)},
    });
}

/** An error response from the API, with its HTTP status. */
export class ApiError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
        this.name = "ApiError";
    }
}

/**
 * The message of an error response as people should read it. The server puts
 * its error kind in front (src-actix/http_error.rs: "not found: …"), which
 * is for logs, not for people.
 */
export function errorText(message: string): string {
    const text = message.replace(/^(an unspecified internal error occurred|bad request|not found|unauthorized|forbidden|service unavailable|upstream error|too many requests): /i, "");
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : message;
}

/** Whether an error means the session is gone (not signed in, or the account is disabled). */
export function isSignedOut(err: unknown): boolean {
    return err instanceof ApiError && (err.status === 401 || err.status === 403);
}

interface FetchOptions extends RequestInit {
    params?: Record<string, string>;
}

async function request<T>(path: string, options: FetchOptions = {}): Promise<T> {
    const { params, ...fetchOptions } = options;

    let url = apiUrl(path);
    if (params) {
        const searchParams = new URLSearchParams(params);
        url += `?${searchParams.toString()}`;
    }

    const response = await fetch(url, {
        ...fetchOptions,
        credentials: config.credentials,
        headers: {
            "Content-Type": "application/json",
            ...authHeaders(),
            ...fetchOptions.headers,
        },
    });

    if (!response.ok) {
        const error = await response.json().catch(() => ({
            error: `HTTP ${response.status}`,
        }));
        throw new ApiError(errorText(error.error || `Request failed: ${response.status}`), response.status);
    }

    return response.json();
}

export const api = {
    get: <T>(path: string, params?: Record<string, string>, headers?: Record<string, string>) =>
        request<T>(path, { method: "GET", params, headers }),

    post: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
        request<T>(path, {
            method: "POST",
            body: body ? JSON.stringify(body) : undefined,
            headers,
        }),

    put: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
        request<T>(path, {
            method: "PUT",
            body: body ? JSON.stringify(body) : undefined,
            headers,
        }),

    delete: <T>(path: string, headers?: Record<string, string>, body?: unknown) =>
        request<T>(path, { method: "DELETE", headers, body: body ? JSON.stringify(body) : undefined }),

    /** POST a file as the raw request body, with the file's own content type. */
    upload: <T>(path: string, file: Blob) =>
        request<T>(path, {
            method: "POST",
            body: file,
            headers: {"Content-Type": file.type || "application/octet-stream"},
        }),
};
