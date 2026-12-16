import {useState} from "react";
import {Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader} from "@heroui/react";
import {useRequestQuota, useRequestTitle} from "../../hooks/useRequests.ts";
import type {RequestOptions} from "../../lib/requests.ts";
import type {TmdbMovieDetail, TmdbTvDetail} from "../../lib/types.ts";
import {tmdbImage} from "../../lib/utils.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import RequestOptionsForm from "../requests/RequestOptionsForm.tsx";

interface RequestModalProps {
    isOpen: boolean;
    onClose: () => void;
    mediaType: "movie" | "tv";
    movie?: TmdbMovieDetail;
    tv?: TmdbTvDetail;
}

/**
 * Ask for a movie or show. People whose requests are approved automatically
 * choose everything about it and it is added at once; everyone else sends a
 * request.
 */
export default function RequestModal({isOpen, onClose, mediaType, movie, tv}: RequestModalProps) {
    const {can} = useAuth();
    const automatic = can("requests.auto");
    const [options, setOptions] = useState<RequestOptions>({});
    const request = useRequestTitle();
    const {data: quota} = useRequestQuota(isOpen);

    const isMovie = mediaType === "movie";
    const item = isMovie ? movie : tv;
    const title = isMovie ? movie?.title : tv?.name;
    const year = (isMovie ? movie?.release_date : tv?.first_air_date)?.slice(0, 4);
    const tvdbId = tv?.external_ids?.tvdb_id ?? undefined;
    const allowance = isMovie ? quota?.movies : quota?.shows;
    const left = allowance ? Math.max(0, allowance.limit - allowance.used) : null;
    const impossible = !isMovie && !tvdbId;
    const close = () => {
        setOptions({});
        onClose();
    };

    return (
        <Modal isOpen={isOpen} onClose={close} size="xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader>Request {title}{year && ` (${year})`}</ModalHeader>
                <ModalBody className="gap-5">
                    <div className="flex gap-4">
                        {item?.poster_path && <img src={tmdbImage(item.poster_path, "w185")} alt="" className="w-[100px] h-[150px] object-cover rounded-lg shrink-0"/>}
                        <p className="text-sm text-default-500 line-clamp-6">{item?.overview}</p>
                    </div>
                    {impossible
                        ? <p className="text-sm text-warning">TMDB doesn't say which show this is on TVDB, so Sonarr can't add it.</p>
                        : <RequestOptionsForm mediaType={mediaType} options={options} onChange={setOptions} simple={!automatic}/>}
                </ModalBody>
                <ModalFooter className="items-center">
                    <p className="flex-1 text-xs text-default-500">
                        {left !== null && quota?.days
                            ? left > 0 ? `${left} of ${allowance!.limit} ${isMovie ? "movies" : "shows"} left for these ${quota.days} days`
                                : `You've requested ${allowance!.limit} ${isMovie ? "movies" : "shows"} in the last ${quota.days} days, which is your limit`
                            : automatic ? `Goes to ${isMovie ? "Radarr" : "Sonarr"} right away` : "Someone who looks after the library will approve it"}
                    </p>
                    <Button variant="light" onPress={close}>Cancel</Button>
                    <Button color="primary" className="font-semibold" isDisabled={!item || impossible || left === 0} isLoading={request.isPending}
                            onPress={() => item && request.mutate({mediaType, tmdbId: item.id, tvdbId: isMovie ? undefined : tvdbId, poster: item.poster_path, options}, {onSuccess: close})}>
                        {automatic ? (isMovie ? "Add movie" : "Add show") : "Send request"}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
