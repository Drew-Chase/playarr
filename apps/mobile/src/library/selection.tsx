// Select mode, the phone's version of the web's SelectionBar: pick titles in
// the grid (a tap toggles one, a long press selects everything from the last
// one tapped), or all of them, then act on them together: mark watched or
// unwatched, add to a playlist or a collection, refresh metadata, analyze, or
// merge them into one item. Only part of the list may be loaded; a range or
// Select all reads the rest.
import {type ReactNode, useCallback, useRef, useState} from "react";
import {ActivityIndicator, Image, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {plexApi, type PlexMediaItem} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, Sheet, toast} from "@playarr/ui-native";
import {art} from "../media";
import {useCan, useUser} from "../session";
import type {ListSource} from "./view";

const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : one + "s"}`;

/** Which items are selected, over `source` (the list as shown). */
export function useSelection(source: ListSource) {
    const [active, setActive] = useState(false);
    const [selected, setSelected] = useState<Map<string, PlexMediaItem>>(new Map());
    const [loading, setLoading] = useState(false);
    // The last item tapped, where a long-press range starts
    const anchor = useRef<number | null>(null);
    // Leaving selection while items load drops what comes in late
    const session = useRef(0);

    const exit = useCallback(() => {
        session.current++;
        setActive(false);
        setSelected(new Map());
        setLoading(false);
        anchor.current = null;
    }, []);

    const addRange = async (from: number, to: number) => {
        const mine = session.current;
        setLoading(true);
        try {
            const items = await source.load(from, to);
            if (mine === session.current) setSelected(prev => new Map([...prev, ...items.map(i => [i.ratingKey, i] as const)]));
        } catch (e) {
            if (mine === session.current) toast.error(`Couldn't select everything: ${message(e)}`);
        } finally {
            if (mine === session.current) setLoading(false);
        }
    };

    const toggle = (index: number, range: boolean) => {
        const item = source.itemAt(index);
        if (!item) return;
        const from = anchor.current;
        anchor.current = index;
        if (range && from != null && from !== index) {
            void addRange(Math.min(from, index), Math.max(from, index));
            return;
        }
        setSelected(prev => {
            const next = new Map(prev);
            if (!next.delete(item.ratingKey)) next.set(item.ratingKey, item);
            return next;
        });
    };

    return {
        active,
        loading,
        start: () => setActive(true),
        exit,
        toggle,
        isSelected: (key: string) => selected.has(key),
        selectAll: () => void addRange(0, source.total - 1),
        clear: () => setSelected(new Map()),
        chosen: [...selected.values()],
    };
}

export type Selection = ReturnType<typeof useSelection>;

/** The check over a poster while selecting. */
export function SelectMark({on, width}: { on: boolean; width: number }) {
    return (
        <View pointerEvents="none" className="absolute left-0 top-0 rounded-large"
              style={{
                  width: width - 6, aspectRatio: 2 / 3, borderWidth: on ? 2 : 0, borderColor: colors.primary.DEFAULT,
                  backgroundColor: on ? "rgba(28,231,131,0.15)" : "transparent",
              }}>
            <View className="absolute top-2 left-2 w-6 h-6 rounded-full items-center justify-center"
                  style={{backgroundColor: on ? colors.primary.DEFAULT : "rgba(0,0,0,0.55)", borderWidth: on ? 0 : 1.5, borderColor: "rgba(255,255,255,0.7)"}}>
                {on ? <Icon icon="mdi:check-bold" size={15} color={colors.primary.foreground}/> : null}
            </View>
        </View>
    );
}

/** Run `fn` over every item, a few at a time, and report how many failed. */
async function forEach(items: PlexMediaItem[], fn: (i: PlexMediaItem) => Promise<unknown>): Promise<number> {
    let failed = 0;
    for (let i = 0; i < items.length; i += 6) {
        const results = await Promise.allSettled(items.slice(i, i + 6).map(fn));
        failed += results.filter(r => r.status === "rejected").length;
    }
    return failed;
}

function Row({icon, title, detail, right, disabled, onPress}: {
    icon?: string; title: string; detail?: string; right?: ReactNode; disabled?: boolean; onPress: () => void;
}) {
    return (
        <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{disabled}}
                   className="flex-row items-center gap-3 py-3 px-1 rounded-medium active:bg-content2" style={{opacity: disabled ? 0.4 : 1}}>
            {icon ? <Icon icon={icon} size={22} color={colors.default[500]}/> : null}
            <View className="flex-1">
                <Text className="text-foreground text-base" numberOfLines={1}>{title}</Text>
                {detail ? <Text className="text-default-500 text-xs" numberOfLines={2}>{detail}</Text> : null}
            </View>
            {right}
        </Pressable>
    );
}

const Group = ({title}: { title: string }) => <Text className="text-default-500 text-xs font-semibold uppercase pt-3 px-1">{title}</Text>;

function ListBody({children}: { children: ReactNode }) {
    const {height} = useWindowDimensions();
    return <ScrollView style={{maxHeight: height * 0.6}} keyboardShouldPersistTaps="handled" contentContainerClassName="gap-0.5">{children}</ScrollView>;
}

/** Add the selected titles to a playlist, or to a new one. */
function PlaylistBody({items, onDone}: { items: PlexMediaItem[]; onDone: () => void }) {
    const qc = useQueryClient();
    const [name, setName] = useState("");
    const {data, isLoading} = useQuery({queryKey: ["plex", "playlists"], queryFn: plexApi.getPlaylists});
    const keys = items.map(i => i.ratingKey);
    const add = useMutation({
        mutationFn: async (target: { id?: string; title: string }) => {
            if (target.id) await plexApi.addToPlaylist(target.id, keys);
            else await plexApi.createPlaylist(target.title, keys);
            return target.title;
        },
        onSuccess: title => {
            toast.success(`Added ${plural(items.length, "title")} to ${title}`);
            void qc.invalidateQueries({queryKey: ["plex"]});
            onDone();
        },
        onError: e => toast.error(message(e)),
    });
    // Video playlists only, as on the web; smart ones fill themselves
    const lists = (data ?? []).filter(p => !p.smart && (!p.playlistType || p.playlistType === "video"));
    return (
        <ListBody>
            <View className="flex-row gap-2 items-end pb-2">
                <View className="flex-1"><Input placeholder="New playlist" value={name} onChangeText={setName}/></View>
                <Button color="primary" icon="mdi:plus" isDisabled={!name.trim()} isLoading={add.isPending && !add.variables?.id}
                        onPress={() => add.mutate({title: name.trim()})}>Create</Button>
            </View>
            {isLoading ? <ActivityIndicator className="py-8" color={colors.primary.DEFAULT}/> : lists.map(p => (
                <Row key={p.ratingKey} icon="mdi:playlist-play" title={p.title} detail={p.leafCount != null ? plural(p.leafCount, "item") : undefined}
                     right={add.isPending && add.variables?.id === p.ratingKey ? <ActivityIndicator color={colors.primary.DEFAULT}/> : null}
                     onPress={() => add.mutate({id: p.ratingKey, title: p.title})}/>
            ))}
        </ListBody>
    );
}

/** Add the selected titles (movies or shows of one library) to a collection, or to a new one. */
function CollectionBody({items, sectionId, onDone}: { items: PlexMediaItem[]; sectionId?: string; onDone: () => void }) {
    const qc = useQueryClient();
    // Items of a library page may not carry their section; the grid knows it
    const section = String(items[0]?.librarySectionID ?? sectionId ?? "");
    const [name, setName] = useState("");
    const {data, isLoading} = useQuery({
        queryKey: ["plex", "collections", section], queryFn: () => plexApi.getLibraryCollections(section), enabled: !!section,
    });
    const keys = items.map(i => i.ratingKey);
    const add = useMutation({
        mutationFn: async (target: { id?: string; title: string }) => {
            if (target.id) await plexApi.addToCollection(target.id, keys);
            else await plexApi.createCollection({sectionId: section, title: target.title, itemType: items[0].type === "show" ? "show" : "movie", ratingKeys: keys});
            return target.title;
        },
        onSuccess: title => {
            toast.success(`Added ${plural(items.length, "title")} to ${title}`);
            void qc.invalidateQueries({queryKey: ["plex"]});
            onDone();
        },
        onError: e => toast.error(message(e)),
    });
    const smart = (c: { smart?: boolean | string }) => c.smart === true || c.smart === "1";
    return (
        <ListBody>
            <View className="flex-row gap-2 items-end pb-2">
                <View className="flex-1"><Input placeholder="New collection" value={name} onChangeText={setName}/></View>
                <Button color="primary" icon="mdi:plus" isDisabled={!name.trim()} isLoading={add.isPending && !add.variables?.id}
                        onPress={() => add.mutate({title: name.trim()})}>Create</Button>
            </View>
            {isLoading ? <ActivityIndicator className="py-8" color={colors.primary.DEFAULT}/>
                : (data ?? []).filter(c => !smart(c as { smart?: boolean | string })).map(c => (
                    <Row key={c.ratingKey} icon="mdi:folder-multiple-image" title={c.title}
                         detail={c.childCount != null ? plural(c.childCount, "title") : undefined}
                         right={add.isPending && add.variables?.id === c.ratingKey ? <ActivityIndicator color={colors.primary.DEFAULT}/> : null}
                         onPress={() => add.mutate({id: c.ratingKey, title: c.title})}/>
                ))}
        </ListBody>
    );
}

const NOUN: Record<string, string> = {movie: "movie", show: "show"};

/** Make the selected titles versions of one item; choose whose title and artwork stay. */
function MergeBody({items, onDone}: { items: PlexMediaItem[]; onDone: () => void }) {
    const qc = useQueryClient();
    const [keep, setKeep] = useState(items[0]);
    const merge = useMutation({
        mutationFn: () => plexApi.mergeItems(keep.ratingKey, items.filter(i => i !== keep).map(i => i.ratingKey)),
        onSuccess: () => {
            void qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(`Merged ${plural(items.length - 1, "item")} into ${keep.title}`);
            onDone();
        },
        onError: e => toast.error(message(e)),
    });
    return (
        <>
            <Text className="text-default-500 text-sm px-1">They become versions of a single item. Choose whose title and artwork stay.</Text>
            <ListBody>
                {items.map(i => (
                    <Pressable key={i.ratingKey} onPress={() => setKeep(i)} accessibilityRole="radio" accessibilityState={{checked: i === keep}}
                               className="flex-row items-center gap-3 py-2 px-1 rounded-medium active:bg-content2">
                        <View className="rounded-small overflow-hidden bg-content2" style={{width: 36, height: 54}}>
                            {i.thumb ? <Image source={art(i.thumb, 72, 108)} className="w-full h-full"/> : null}
                        </View>
                        <View className="flex-1">
                            <Text className="text-foreground text-base" numberOfLines={1}>{i.title}</Text>
                            <Text className="text-default-500 text-xs">{[i.year, i.Media?.length ? plural(i.Media.length, "version") : null].filter(Boolean).join(" · ")}</Text>
                        </View>
                        <Icon icon={i === keep ? "mdi:radiobox-marked" : "mdi:radiobox-blank"} size={22} color={i === keep ? colors.primary.DEFAULT : colors.default[400]}/>
                    </Pressable>
                ))}
            </ListBody>
            <View className="flex-row justify-end gap-2">
                <Button color="primary" isLoading={merge.isPending} onPress={() => merge.mutate()}>Merge</Button>
            </View>
        </>
    );
}

type Dialog = "actions" | "playlist" | "collection" | "merge";

/** The bar over the grid while selecting: count, select all, and the actions. */
export function SelectionBar({selection, total, bottom, sectionId}: { selection: Selection; total: number; bottom: number; sectionId?: string }) {
    const qc = useQueryClient();
    const can = useCan();
    const isGuest = !!useUser().isGuest;
    const [dialog, setDialog] = useState<Dialog | null>(null);
    const [busy, setBusy] = useState(false);
    const items = selection.chosen;
    const count = items.length;
    const collectable = count > 0 && items.every(i => i.type === "movie" || i.type === "show")
        && new Set(items.map(i => i.librarySectionID)).size <= 1;
    const mergeable = can("metadata.edit") && count > 1 && count <= 51 && ["movie", "show"].includes(items[0].type)
        && items.every(i => i.type === items[0].type && i.librarySectionID === items[0].librarySectionID);

    const run = async (label: string, fn: (i: PlexMediaItem) => Promise<unknown>, refresh = true) => {
        setDialog(null);
        setBusy(true);
        const failed = await forEach(items, fn);
        setBusy(false);
        if (failed) toast.error(`${label} ${plural(count - failed, "item")}; ${failed} failed`);
        else toast.success(`${label} ${plural(count, "item")}`);
        if (refresh) void qc.invalidateQueries({queryKey: ["plex"]});
    };

    if (!selection.active) return null;
    const close = () => setDialog(null);
    const done = () => {
        setDialog(null);
        selection.exit();
    };
    const title = dialog === "playlist" ? "Add to playlist" : dialog === "collection" ? "Add to collection"
        : dialog === "merge" ? `Merge ${count} ${NOUN[items[0]?.type] ?? "item"}s into one?` : `${count.toLocaleString()} selected`;

    return (
        <>
            <View className="absolute left-3 right-3 flex-row items-center gap-1 rounded-full bg-content1 border border-divider px-1.5 py-1.5"
                  style={{bottom, elevation: 12, shadowColor: "#000", shadowOpacity: 0.4, shadowRadius: 16, shadowOffset: {width: 0, height: 6}}}
                  accessibilityRole="toolbar" accessibilityLabel="Selected items">
                <Button size="sm" variant="light" pill icon="mdi:close" accessibilityLabel="Stop selecting" onPress={selection.exit}/>
                <Text className="text-foreground text-sm font-semibold px-1" accessibilityLiveRegion="polite">{count.toLocaleString()}</Text>
                <View className="flex-1 items-start">
                    {selection.loading ? <ActivityIndicator size="small" color={colors.primary.DEFAULT}/> : (
                        <Button size="sm" variant="light" pill onPress={count === total ? selection.clear : selection.selectAll}>
                            {count === total ? "Clear" : "Select all"}
                        </Button>
                    )}
                </View>
                {!isGuest ? (
                    <Button size="sm" variant="flat" pill icon="mdi:playlist-plus" accessibilityLabel="Add to playlist" isDisabled={!count || busy}
                            onPress={() => setDialog("playlist")}/>
                ) : null}
                {can("collections.manage") ? (
                    <Button size="sm" variant="flat" pill icon="mdi:folder-multiple-image" accessibilityLabel="Add to collection"
                            isDisabled={!collectable || busy} onPress={() => setDialog("collection")}/>
                ) : null}
                <Button size="sm" variant="flat" pill icon="mdi:dots-horizontal" accessibilityLabel="More actions" isLoading={busy}
                        isDisabled={!count || busy || isGuest} onPress={() => setDialog("actions")}/>
            </View>
            {dialog ? (
                <Sheet isOpen onClose={close} title={title}>
                    {dialog === "playlist" ? <PlaylistBody items={items} onDone={done}/>
                        : dialog === "collection" ? <CollectionBody items={items} sectionId={sectionId} onDone={done}/>
                            : dialog === "merge" ? <MergeBody items={items} onDone={done}/> : (
                                <ListBody>
                                    <Group title="Your watch status"/>
                                    <Row icon="mdi:eye-check-outline" title="Mark as watched" onPress={() => void run("Marked watched:", i => plexApi.scrobble(i.ratingKey))}/>
                                    <Row icon="mdi:eye-off-outline" title="Mark as unwatched" onPress={() => void run("Marked unwatched:", i => plexApi.unscrobble(i.ratingKey))}/>
                                    <Group title="Plex"/>
                                    <Row icon="mdi:database-refresh-outline" title="Refresh metadata" detail="Fetch details and artwork again"
                                         disabled={!can("metadata.edit")} onPress={() => void run("Refreshing", i => plexApi.refreshItem(i.ratingKey), false)}/>
                                    <Row icon="mdi:chart-timeline-variant" title="Analyze" detail="Read the files' streams and bitrate"
                                         disabled={!can("metadata.edit")} onPress={() => void run("Analyzing", i => plexApi.analyzeItem(i.ratingKey), false)}/>
                                    <Row icon="mdi:call-merge" title="Merge" detail={mergeable ? "Make them versions of one item" : "Pick two or more of the same kind"}
                                         disabled={!mergeable} onPress={() => setDialog("merge")}/>
                                </ListBody>
                            )}
                </Sheet>
            ) : null}
        </>
    );
}
