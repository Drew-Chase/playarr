import {useState} from "react";
import {Button, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMatchActions, useMatchSearch} from "../../hooks/useLibraryEdits.ts";
import {plexThumb} from "../../lib/utils.ts";
import type {PlexMatchResult, PlexMediaItem} from "../../lib/types.ts";

/** "tmdb://603" → "TMDB 603", for the ids an item is matched to. */
function guidLabel(id: string): string {
    const [scheme, value] = id.split("://");
    const names: Record<string, string> = {tmdb: "TMDB", imdb: "IMDb", tvdb: "TVDB"};
    return `${names[scheme] ?? scheme} ${value ?? ""}`.trim();
}

/** Agent posters are absolute URLs to the agent's image host; anything else is not shown. */
function resultThumb(result: PlexMatchResult): string | undefined {
    return result.thumb && /^https?:\/\//.test(result.thumb) ? result.thumb : undefined;
}

/**
 * Fix a wrong match (admin only): search the item's agent, pick the right
 * title, or unmatch. Opens with a search for the item's own title and year.
 */
export default function FixMatchModal({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const [title, setTitle] = useState(item.title);
    const [year, setYear] = useState(item.year ? String(item.year) : "");
    const [search, setSearch] = useState<{ title?: string; year?: number }>({title: item.title, year: item.year});
    const [picked, setPicked] = useState<PlexMatchResult | null>(null);
    const {data: results, isFetching, isError, error} = useMatchSearch(item.ratingKey, search);
    const {apply, unmatch} = useMatchActions(item);
    const busy = apply.isPending || unmatch.isPending;
    const unmatched = !item.guid || item.guid.startsWith("local://");
    const ids = (item.Guid ?? []).map(g => guidLabel(g.id));

    const runSearch = () => {
        const y = Number(year);
        setPicked(null);
        setSearch({title: title.trim() || undefined, year: Number.isInteger(y) && y > 1800 ? y : undefined});
    };

    return (
        <Modal isOpen onClose={onClose} size="2xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex items-center gap-2">
                    <Icon icon="mdi:link-variant" width="22" className="text-primary"/>
                    Fix match
                </ModalHeader>
                <ModalBody className="gap-4">
                    {/* The item as Plex has it now */}
                    <div className="flex items-center gap-3 rounded-large bg-content2 p-3">
                        <div className={`${item.type === "episode" ? "aspect-video w-24" : "aspect-[2/3] w-12"} shrink-0 rounded-medium overflow-hidden bg-content3`}>
                            {item.thumb && <img src={plexThumb(item.ratingKey, item.thumb)} alt="" className="w-full h-full object-cover"/>}
                        </div>
                        <div className="min-w-0 flex-1">
                            <p className="font-semibold truncate">{item.title}{item.year ? <span className="text-default-500 font-normal"> ({item.year})</span> : null}</p>
                            <p className="text-sm text-default-500 truncate">
                                {unmatched ? "Not matched" : ids.length ? `Matched to ${ids.join(" · ")}` : "Matched"}
                            </p>
                        </div>
                    </div>

                    <form
                        className="flex gap-2 items-end"
                        onSubmit={(e) => {
                            e.preventDefault();
                            runSearch();
                        }}
                    >
                        <Input
                            id="match-title"
                            label="Title"
                            labelPlacement="outside"
                            placeholder="Title to search for"
                            value={title}
                            onValueChange={setTitle}
                            startContent={<Icon icon="mdi:magnify" width="18" className="text-default-400"/>}
                            className="flex-1"
                        />
                        <Input
                            id="match-year"
                            label="Year"
                            labelPlacement="outside"
                            placeholder="Any"
                            inputMode="numeric"
                            maxLength={4}
                            value={year}
                            onValueChange={(v) => setYear(v.replace(/\D/g, ""))}
                            className="w-24"
                        />
                        <Button type="submit" variant="flat" isLoading={isFetching}>Search</Button>
                    </form>

                    <div role="radiogroup" aria-label="Matches" className="flex flex-col gap-2">
                        {isFetching && !results ? (
                            <div className="flex justify-center py-10"><Spinner/></div>
                        ) : isError ? (
                            <p className="text-sm text-danger text-center py-6">{error instanceof Error ? error.message : "The search failed."}</p>
                        ) : !results?.length ? (
                            <p className="text-sm text-default-500 text-center py-6">No matches. Try a shorter title or leave the year empty.</p>
                        ) : results.map(result => {
                            const selected = picked?.guid === result.guid;
                            const thumb = resultThumb(result);
                            return (
                                <button
                                    key={result.guid}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    onClick={() => setPicked(result)}
                                    className={`flex items-center gap-3 rounded-large p-2 pr-4 text-left ring-2 transition-colors focus-visible:outline-none focus-visible:ring-primary/70 ${selected ? "ring-primary bg-primary/10" : "ring-transparent bg-content2/60 hover:bg-content2"}`}
                                >
                                    <span className="w-12 aspect-[2/3] shrink-0 rounded-medium overflow-hidden bg-content3 flex items-center justify-center">
                                        {thumb
                                            ? <img src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-cover"/>
                                            : <Icon icon="mdi:image-off-outline" width="20" className="text-default-400"/>}
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="flex items-center gap-2">
                                            <span className="font-semibold truncate">{result.name}</span>
                                            {result.matched && <Chip size="sm" variant="flat">Current</Chip>}
                                        </span>
                                        <span className="block text-sm text-default-500">
                                            {result.year ?? "Year unknown"}
                                            {result.score != null && ` · ${result.score}% match`}
                                        </span>
                                    </span>
                                    <span className={`w-5 h-5 shrink-0 rounded-full border-2 flex items-center justify-center ${selected ? "border-primary" : "border-default-400"}`}>
                                        {selected && <span className="w-2.5 h-2.5 rounded-full bg-primary"/>}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </ModalBody>
                <ModalFooter className="items-center">
                    {!unmatched && (
                        <Button
                            variant="light"
                            color="danger"
                            className="mr-auto"
                            startContent={<Icon icon="mdi:link-variant-off" width="18"/>}
                            isLoading={unmatch.isPending}
                            isDisabled={busy}
                            onPress={() => unmatch.mutate(undefined, {onSuccess: onClose})}
                        >
                            Unmatch
                        </Button>
                    )}
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button
                        color="primary"
                        isDisabled={!picked || busy}
                        isLoading={apply.isPending}
                        onPress={() => picked && apply.mutate({guid: picked.guid, name: picked.name, year: picked.year}, {onSuccess: onClose})}
                    >
                        Use this match
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
