import {Button} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMyRequests} from "../../hooks/useRequests.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";

/** The Request button of a title's page, or what became of the request. */
export default function RequestAction({mediaType, tmdbId, label = "Request", onPress}: {
    mediaType: "movie" | "tv"; tmdbId: number; label?: string; onPress: () => void;
}) {
    const {can} = useAuth();
    const {data: mine} = useMyRequests();
    if (!can("arr.request")) return null;
    const waiting = mine?.some(r => r.mediaType === mediaType && r.tmdbId === tmdbId && (r.status === "pending" || r.status === "adding"));
    return (
        <Button color={waiting ? "default" : "primary"} variant={waiting ? "flat" : "solid"} radius="sm" size="lg" isDisabled={waiting} className="font-semibold"
                startContent={<Icon icon={waiting ? "mdi:clock-outline" : "mdi:plus"} width="24"/>} onPress={onPress}>
            {waiting ? "Waiting for approval" : label}
        </Button>
    );
}
