import {toast} from "sonner";
import {type PlexMediaItem, useItemArr as useCoreItemArr} from "@playarr/core";

export {extractTmdbId} from "@playarr/core";

/** The shared hook (in @playarr/core), with the web's toasts around searching. */
export function useItemArr(item: PlexMediaItem | undefined) {
    const found = useCoreItemArr(item);
    const autoSearch = async () => {
        try {
            const name = await found.autoSearch();
            if (name) toast.success(`Searching for ${name}`);
        } catch {
            toast.error("Failed to trigger search");
        }
    };
    return {...found, autoSearch};
}
