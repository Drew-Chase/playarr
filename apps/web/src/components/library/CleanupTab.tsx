import {Button, Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useState} from "react";
import {Link, useSearchParams} from "react-router-dom";
import {useCleanup, useVersionActions} from "../../hooks/useVersions.ts";
import type {CleanupKind} from "../../lib/plex.ts";
import type {PlexLibrary, PlexMediaItem} from "../../lib/types.ts";
import {formatFileSize, plexThumb} from "../../lib/utils.ts";
import {isOptimized} from "../../lib/versions.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import FixMatchModal from "../media/FixMatchModal.tsx";
import ItemMenu from "../media/ItemMenu.tsx";
import {VersionRow} from "../media/VersionsModal.tsx";

const pad = (n?: number) => String(n ?? 0).padStart(2, "0");

/** Poster, title and what is known of the files, linking to the item. */
function Title({item, detail}: { item: PlexMediaItem; detail: string }) {
    const episode = item.type === "episode";
    return (
        <Link to={`/detail/${item.ratingKey}`} className="flex items-center gap-3 min-w-0 flex-1 group">
            <span className={`${episode ? "w-20 aspect-video" : "w-9 aspect-[2/3]"} rounded-small overflow-hidden bg-content3 shrink-0`}>
                {item.thumb && <img src={plexThumb(item.ratingKey, item.thumb)} alt="" loading="lazy" className="w-full h-full object-cover"/>}
            </span>
            <span className="min-w-0">
                <span className="block text-sm font-semibold truncate group-hover:underline">
                    {episode ? `${item.grandparentTitle} · S${pad(item.parentIndex)}E${pad(item.index)} · ${item.title}` : `${item.title}${item.year ? ` (${item.year})` : ""}`}
                </span>
                <span className="block text-xs text-default-500 break-all line-clamp-2">{detail}</span>
            </span>
        </Link>
    );
}

function More({item}: { item: PlexMediaItem }) {
    return (
        <ItemMenu item={item} isWatched={!!item.viewCount}>
            <Button isIconOnly size="sm" variant="light" aria-label={`Actions for ${item.title}`}><Icon icon="mdi:dots-vertical" width="20"/></Button>
        </ItemMenu>
    );
}

function Unmatched({item}: { item: PlexMediaItem }) {
    const [matching, setMatching] = useState(false);
    return (
        <li className="flex items-center gap-3 px-4 py-3">
            <Title item={item} detail={item.Media?.[0]?.Part?.[0]?.file ?? (item.leafCount ? `${item.leafCount} episodes` : "No match")}/>
            <Button size="sm" variant="flat" color="primary" onPress={() => setMatching(true)}>Match</Button>
            <More item={item}/>
            {matching && <FixMatchModal item={item} onClose={() => setMatching(false)}/>}
        </li>
    );
}

function Duplicate({item}: { item: PlexMediaItem }) {
    const {can} = useAuth();
    const {split, remove} = useVersionActions(item);
    const versions = item.Media ?? [];
    const size = versions.flatMap(m => m.Part ?? []).reduce((n, p) => n + (p.size || 0), 0);
    const made = versions.filter(isOptimized).length;
    const detail = [`${versions.length} versions`, formatFileSize(size), made && `${made} made by Plex`].filter(Boolean).join(" · ");
    return (
        <li className="py-1">
            <div className="flex items-center gap-3 px-4 pt-3">
                <Title item={item} detail={detail}/>
                <Button size="sm" variant="flat" isLoading={split.isPending} onPress={() => split.mutate()}>Split</Button>
                <More item={item}/>
            </div>
            <ul className="sm:ml-12">
                {versions.map(m => (
                    <VersionRow key={m.id} media={m} isDeleting={remove.isPending && remove.variables?.id === m.id}
                                onDelete={can("media.delete") && versions.length > 1 ? () => remove.mutate(m) : undefined}/>
                ))}
            </ul>
        </li>
    );
}

const EMPTY: Record<CleanupKind, [string, string]> = {
    unmatched: ["Everything is matched", "Plex knows every title in this library."],
    duplicates: ["No duplicates", "No title in this library has more than one version."],
};

/** A library's unmatched items and the ones with several versions, with what can be done about them. */
export default function CleanupTab({library}: { library: PlexLibrary }) {
    const [params, setParams] = useSearchParams();
    const kind: CleanupKind = params.get("show") === "duplicates" ? "duplicates" : "unmatched";
    const lists = {unmatched: useCleanup(library.key, "unmatched"), duplicates: useCleanup(library.key, "duplicates")};
    const list = lists[kind];
    const items = list.data?.pages.flatMap(p => p.items) ?? [];
    const label = (k: CleanupKind, title: string) => {
        const total = lists[k].data?.pages[0].total;
        return <span>{title}{total !== undefined && <span className="ml-2 tabular-nums opacity-70">{total.toLocaleString()}</span>}</span>;
    };
    return (
        <div className="mt-6 max-w-5xl">
            <Tabs aria-label="Show" radius="full" size="sm" color="primary" selectedKey={kind}
                  onSelectionChange={k => k !== kind && setParams({tab: "cleanup", ...(k === "duplicates" ? {show: "duplicates"} : {})}, {replace: true})}
                  classNames={{tabList: "bg-content2/80 ring-1 ring-white/5 p-1", tab: "px-4 h-8", tabContent: "font-semibold text-default-600"}}>
                <Tab key="unmatched" title={label("unmatched", "Unmatched")}/>
                <Tab key="duplicates" title={label("duplicates", "Duplicates")}/>
            </Tabs>
            {list.isLoading ? <div className="flex justify-center py-20"><Spinner/></div> : list.isError ? (
                <div className="flex flex-col items-center py-20 gap-3">
                    <p className="text-default-500">{list.error.message}</p>
                    <Button size="sm" radius="full" variant="flat" onPress={() => void list.refetch()}>Try again</Button>
                </div>
            ) : !items.length ? (
                <div className="flex flex-col items-center text-center py-20 gap-1">
                    <Icon icon="mdi:check-circle-outline" width="40" className="text-primary mb-2"/>
                    <p className="font-semibold">{EMPTY[kind][0]}</p>
                    <p className="text-sm text-default-500">{EMPTY[kind][1]}</p>
                </div>
            ) : (
                <>
                    <ul className="mt-6 rounded-large bg-content1/60 ring-1 ring-white/5 divide-y divide-white/[0.06]">
                        {items.map(i => kind === "unmatched" ? <Unmatched key={i.ratingKey} item={i}/> : <Duplicate key={i.ratingKey} item={i}/>)}
                    </ul>
                    {list.hasNextPage && (
                        <div className="flex justify-center mt-5">
                            <Button radius="full" variant="flat" isLoading={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()}>
                                Show more ({(list.data!.pages[0].total - items.length).toLocaleString()} left)
                            </Button>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
