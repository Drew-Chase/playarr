import {useEffect, useState} from "react";
import {useNavigate, useParams} from "react-router-dom";
import {
    Button,
    Dropdown,
    DropdownItem,
    DropdownMenu,
    DropdownTrigger,
    Modal,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    Select,
    SelectItem,
    Spinner,
    Switch,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {useCollectionItems, useMetadata} from "../hooks/usePlex.ts";
import {useCollectionEdits} from "../hooks/useLibraryEdits.ts";
import MediaCard from "../components/media/MediaCard.tsx";
import EditMetadataModal from "../components/media/EditMetadataModal.tsx";
import SmartListModal from "../components/media/SmartListModal.tsx";
import {parseSmartContent, smartApi, type CollectionSettings} from "../lib/smart.ts";
import {plexImage, shuffleArray} from "../lib/utils.ts";
import {usePlayer} from "../providers/PlayerProvider.tsx";
import {useAuth} from "../providers/AuthProvider.tsx";
import type {PlexCollection, PlexMediaItem} from "../lib/types.ts";

const MODES = [
    {key: "-1", label: "Library default", help: "Follow the library's own setting"},
    {key: "0", label: "Hide collection", help: "Show the items in the library, not the collection"},
    {key: "1", label: "Hide items in this collection", help: "Show the collection in place of its items"},
    {key: "2", label: "Show collection and its items", help: "Show both in the library"},
];
const SORTS = [
    {key: "0", label: "Release date"},
    {key: "1", label: "Alphabetical"},
    {key: "2", label: "Custom"},
];

/** Display mode, item order, and where Plex features the collection. */
function CollectionSettingsModal({id, onClose}: { id: string; onClose: () => void }) {
    const qc = useQueryClient();
    const {data, isLoading, isError} = useQuery({queryKey: ["plex", "collection-settings", id], queryFn: () => smartApi.collectionSettings(id)});
    const [draft, setDraft] = useState<CollectionSettings>({});
    useEffect(() => {
        if (data) setDraft(data);
    }, [data]);
    const changed = !!data && JSON.stringify(draft) !== JSON.stringify(data);
    const save = useMutation({
        mutationFn: () => {
            const diff = Object.fromEntries(Object.entries(draft).filter(([k, v]) => data?.[k as keyof CollectionSettings] !== v));
            return smartApi.saveCollectionSettings(id, diff);
        },
        onSuccess: () => {
            qc.invalidateQueries({queryKey: ["plex"]});
            toast.success("Collection settings saved");
            onClose();
        },
        onError: (err) => toast.error(`Could not save: ${err instanceof Error ? err.message : String(err)}`),
    });
    const toggle = (key: keyof CollectionSettings, label: string, help: string) => (
        <div className="flex items-center justify-between gap-4 py-3">
            <div>
                <p className="text-sm font-medium">{label}</p>
                <p className="text-xs text-default-500">{help}</p>
            </div>
            <Switch aria-label={label} size="sm" isSelected={!!draft[key]} onValueChange={v => setDraft(d => ({...d, [key]: v}))}/>
        </div>
    );

    return (
        <Modal isOpen onClose={onClose} size="lg" backdrop="blur">
            <ModalContent>
                <ModalHeader>Collection settings</ModalHeader>
                <ModalBody className="gap-4">
                    {isLoading ? <Spinner className="self-center"/> : isError ? (
                        <p className="text-sm text-danger">Couldn't read this collection's settings from Plex.</p>
                    ) : (
                        <>
                            <Select label="In the library" labelPlacement="outside" selectedKeys={[String(draft.collectionMode ?? -1)]}
                                    description={MODES.find(m => m.key === String(draft.collectionMode ?? -1))?.help}
                                    onSelectionChange={k => setDraft(d => ({...d, collectionMode: Number([...k][0] ?? -1)}))}>
                                {MODES.map(m => <SelectItem key={m.key}>{m.label}</SelectItem>)}
                            </Select>
                            <Select label="Sort items by" labelPlacement="outside" selectedKeys={[String(draft.collectionSort ?? 0)]}
                                    description={draft.collectionSort === 2 ? "Drag items on the collection page to order them" : undefined}
                                    onSelectionChange={k => setDraft(d => ({...d, collectionSort: Number([...k][0] ?? 0)}))}>
                                {SORTS.map(s => <SelectItem key={s.key}>{s.label}</SelectItem>)}
                            </Select>
                            <div className="divide-y divide-white/5">
                                {toggle("promotedToRecommended", "Feature in library recommendations", "A row on the library's Recommended tab")}
                                {toggle("promotedToOwnHome", "Feature on your Home", "A row on the server owner's Home screen")}
                                {toggle("promotedToSharedHome", "Feature on friends' Home", "A row on Home for people you share with")}
                            </div>
                        </>
                    )}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isDisabled={!changed} isLoading={save.isPending} onPress={() => save.mutate()}>Save</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/** A collection: artwork, summary, play and shuffle, its items, and edit actions. */
export default function Collection() {
    const {id = ""} = useParams<{ id: string }>();
    const navigate = useNavigate();
    const {can} = useAuth();
    const {addToQueue, clearQueue} = usePlayer();
    const {data: meta, isLoading} = useMetadata(id);
    const {data: items, isLoading: itemsLoading} = useCollectionItems(id);
    const {remove} = useCollectionEdits();
    const [dialog, setDialog] = useState<"edit" | "artwork" | "settings" | "rules" | "delete" | null>(null);

    const collection = meta as unknown as (PlexCollection & { summary?: string }) | undefined;
    const smart = collection?.smart === true || collection?.smart === "1";
    const sectionId = collection?.librarySectionID != null ? String(collection.librarySectionID) : "";
    const canManage = can("collections.manage");
    const canEdit = can("metadata.edit");

    if (isLoading) return <div className="flex justify-center items-center h-64"><Spinner size="lg"/></div>;
    if (!collection) {
        return (
            <div className="flex flex-col items-center text-center py-32 gap-3">
                <Icon icon="mdi:folder-alert-outline" width="40" className="text-default-400"/>
                <p className="font-semibold">This collection isn't on the server any more</p>
                <Button size="sm" variant="flat" onPress={() => navigate(-1)}>Go back</Button>
            </div>
        );
    }

    const list = items ?? [];
    const playable = (item: PlexMediaItem) => item.type === "movie" || item.type === "episode";
    const play = (order: PlexMediaItem[], label: string) => {
        const queue = order.filter(playable);
        if (queue.length === 0) return;
        clearQueue();
        addToQueue(queue);
        navigate(`/player/${queue[0].ratingKey}?from=${encodeURIComponent(`/collection/${id}`)}`);
        toast.success(label);
    };

    const backdrop = plexImage(collection.art, 1920, 1080);
    const poster = plexImage(collection.thumb, 300, 450);
    const years = collection.minYear && collection.maxYear
        ? collection.minYear === collection.maxYear ? `${collection.minYear}` : `${collection.minYear}–${collection.maxYear}`
        : "";

    return (
        <div className="relative">
            {/* Backdrop */}
            <div className="absolute inset-x-0 top-0 h-[60vh] overflow-hidden -z-0" aria-hidden>
                {backdrop && <img src={backdrop} alt="" className="w-full h-full object-cover opacity-40"/>}
                <div className="absolute inset-0 bg-gradient-to-b from-background/30 via-background/70 to-background"/>
            </div>

            <div className="relative px-4 md:px-12 lg:px-16 pt-20 pb-12">
                <Button size="sm" variant="light" radius="full" className="-ml-2 mb-4 text-default-600"
                        startContent={<Icon icon="mdi:arrow-left" width="18"/>}
                        onPress={() => navigate(sectionId ? `/library/${sectionId}?tab=collections` : "/")}>
                    {collection.librarySectionTitle ? `${collection.librarySectionTitle} collections` : "Collections"}
                </Button>
                <div className="flex flex-col md:flex-row gap-6 md:gap-8 items-start mb-10">
                    <div className="w-40 md:w-52 shrink-0 aspect-[2/3] rounded-xl overflow-hidden bg-content2 shadow-card ring-1 ring-white/10">
                        {poster ? <img src={poster} alt="" className="w-full h-full object-cover"/> : (
                            <span className="flex items-center justify-center w-full h-full text-default-400">
                                <Icon icon="mdi:folder-multiple-image" width="56"/>
                            </span>
                        )}
                    </div>
                    <div className="flex-1 min-w-0 md:pt-8">
                        <p className="text-xs font-semibold uppercase tracking-wider text-default-400 flex items-center gap-1.5">
                            <Icon icon={smart ? "mdi:auto-fix" : "mdi:folder-multiple-image"} width="14"/>
                            {smart ? "Smart collection" : "Collection"}
                            {collection.librarySectionTitle && <> · <button type="button" className="hover:text-primary" onClick={() => navigate(`/library/${sectionId}?tab=collections`)}>{collection.librarySectionTitle}</button></>}
                        </p>
                        <h1 className="text-3xl md:text-4xl font-extrabold mt-1">{collection.title}</h1>
                        <p className="text-sm text-default-500 mt-1">
                            {list.length.toLocaleString()} {list.length === 1 ? "item" : "items"}{years ? ` · ${years}` : ""}
                        </p>
                        {collection.summary && <p className="text-default-600 mt-3 max-w-3xl line-clamp-4">{collection.summary}</p>}

                        <div className="flex flex-wrap items-center gap-2 mt-5">
                            {list.some(playable) && (
                                <>
                                    <Button color="primary" radius="full" startContent={<Icon icon="mdi:play" width="20"/>}
                                            onPress={() => play(list, `Playing ${collection.title}`)}>
                                        Play
                                    </Button>
                                    <Button variant="flat" radius="full" startContent={<Icon icon="mdi:shuffle-variant" width="18"/>}
                                            onPress={() => play(shuffleArray(list), `Shuffling ${collection.title}`)}>
                                        Shuffle
                                    </Button>
                                </>
                            )}
                            {(canManage || canEdit) && (
                                <Dropdown placement="bottom-start">
                                    <DropdownTrigger>
                                        <Button isIconOnly variant="flat" radius="full" aria-label="More actions">
                                            <Icon icon="mdi:dots-horizontal" width="20"/>
                                        </Button>
                                    </DropdownTrigger>
                                    <DropdownMenu aria-label="Collection actions"
                                                  disabledKeys={[...(canEdit ? [] : ["edit", "artwork"]), ...(canManage ? [] : ["settings", "rules", "delete"]), ...(smart ? [] : ["rules"])]}
                                                  onAction={k => setDialog(k as typeof dialog)}>
                                        <DropdownItem key="edit" startContent={<Icon icon="mdi:pencil-outline" width="18"/>}>Edit details</DropdownItem>
                                        <DropdownItem key="artwork" startContent={<Icon icon="mdi:image-edit-outline" width="18"/>}>Change artwork</DropdownItem>
                                        <DropdownItem key="settings" startContent={<Icon icon="mdi:tune-variant" width="18"/>}>Settings</DropdownItem>
                                        <DropdownItem key="rules" className={smart ? "" : "hidden"} startContent={<Icon icon="mdi:filter-cog-outline" width="18"/>}>Edit rules</DropdownItem>
                                        <DropdownItem key="delete" className="text-danger" color="danger" startContent={<Icon icon="mdi:trash-can-outline" width="18"/>}>Delete collection</DropdownItem>
                                    </DropdownMenu>
                                </Dropdown>
                            )}
                        </div>
                    </div>
                </div>

                {itemsLoading ? (
                    <div className="flex justify-center py-12"><Spinner/></div>
                ) : list.length === 0 ? (
                    <div className="flex flex-col items-center text-center py-16 gap-2">
                        <Icon icon="mdi:folder-outline" width="40" className="text-default-400"/>
                        <p className="font-semibold">Nothing in this collection</p>
                        <p className="text-sm text-default-500">{smart ? "No items match its rules right now." : "Add titles from their ⋮ menu, under Collections…"}</p>
                    </div>
                ) : (
                    <div className="grid-posters">
                        {list.map(item => (
                            <div key={item.ratingKey} className="pb-8">
                                <MediaCard item={item} variant="portrait" showProgress lazy/>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {(dialog === "edit" || dialog === "artwork") && (
                <EditMetadataModal isOpen onClose={() => setDialog(null)} item={meta as PlexMediaItem} initialTab={dialog === "artwork" ? "artwork" : "details"}/>
            )}
            {dialog === "settings" && <CollectionSettingsModal id={id} onClose={() => setDialog(null)}/>}
            {dialog === "rules" && (
                <SmartListModal kind="collection" sectionId={sectionId} onClose={() => setDialog(null)}
                                existing={{id, title: collection.title, filter: parseSmartContent(collection.content)}}/>
            )}
            <Modal isOpen={dialog === "delete"} onClose={() => setDialog(null)} size="sm" backdrop="blur">
                <ModalContent>
                    <ModalHeader>Delete "{collection.title}"?</ModalHeader>
                    <ModalBody>
                        <p className="text-sm text-default-500">The collection goes for everyone who uses this library. Its movies and shows stay.</p>
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setDialog(null)}>Cancel</Button>
                        <Button color="danger" isLoading={remove.isPending}
                                onPress={() => remove.mutate({id, sectionId}, {
                                    onSuccess: () => navigate(sectionId ? `/library/${sectionId}?tab=collections` : "/", {replace: true}),
                                })}>
                            Delete
                        </Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </div>
    );
}
