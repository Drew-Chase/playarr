const API_BASE = "/api";

/** An error response from the API, with its HTTP status. */
export class ApiError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
        this.name = "ApiError";
    }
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

    let url = `${API_BASE}${path}`;
    if (params) {
        const searchParams = new URLSearchParams(params);
        url += `?${searchParams.toString()}`;
    }

    const response = await fetch(url, {
        ...fetchOptions,
        credentials: "same-origin",
        headers: {
            "Content-Type": "application/json",
            ...fetchOptions.headers,
        },
    });

    if (!response.ok) {
        const error = await response.json().catch(() => ({
            error: `HTTP ${response.status}`,
        }));
        throw new ApiError(error.error || `Request failed: ${response.status}`, response.status);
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
