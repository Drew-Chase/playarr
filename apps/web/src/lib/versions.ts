// Naming and finding versions lives in @playarr/core, shared with the apps;
// player links are the web's own.
export {findVersion, isOptimized, versionDetail, versionId, versionName} from "@playarr/core";

/** Player link for an item, optionally a version of it and a start position. */
export function playerPath(ratingKey: string, {version, from, start}: { version?: string | null; from?: string | null; start?: number }): string {
    const params = new URLSearchParams();
    if (version) params.set("v", version);
    if (start !== undefined) params.set("t", String(start));
    if (from) params.set("from", from);
    const query = params.toString();
    return `/player/${ratingKey}${query ? `?${query}` : ""}`;
}
