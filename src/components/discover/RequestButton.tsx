import {Button} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useRequestTitle} from "../../hooks/useRequests.ts";
import {requestTitle} from "../../lib/requests.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";

/** Requests a title with the defaults, without asking anything. */
export default function RequestButton({tmdbId, mediaType}: { tmdbId: number; mediaType: "movie" | "tv" }) {
    const {can} = useAuth();
    const request = useRequestTitle();
    if (!can("arr.request")) return null;
    return (
        <Button size="sm" color={request.isSuccess ? "success" : "primary"} variant="flat" className="w-full mt-1"
                isDisabled={request.isSuccess} isLoading={request.isPending}
                startContent={request.isPending ? undefined : <Icon icon={request.isSuccess ? "mdi:check" : "mdi:plus"} width="14"/>}
                onPress={() => request.mutate(() => requestTitle(mediaType, tmdbId))}>
            {request.isSuccess ? "Requested" : "Request"}
        </Button>
    );
}
