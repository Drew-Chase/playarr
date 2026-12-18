// A new smart playlist or smart collection, the phone's version of the web's
// SmartListModal: rules on library fields, match all or any, sort and limit,
// with a live count and the first matches. It can start from the library's
// current filters.
import {useMemo, useState} from "react";
import {ActivityIndicator, Image, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {itemTypesFor, type PlexLibrary, smartApi, type SmartFilter, type SmartItemType, type SmartRule} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, Sheet, Tabs, toast} from "@playarr/ui-native";
import {art} from "@playarr/app-native";
import {Choice, type Picking, RuleEditor, SheetBody, useDebounced, useFilterCatalog} from "./filters";

export type SmartKind = "playlist" | "collection";

export function SmartListSheet({kind, library, initial, onClose}: {
    kind: SmartKind;
    library: PlexLibrary;
    /** Start from these rules (the library's current filters). */
    initial?: { itemType: SmartItemType; rules: SmartRule[]; matchAny: boolean; sort?: string };
    onClose: () => void;
}) {
    const router = useRouter();
    const qc = useQueryClient();
    const {height} = useWindowDimensions();
    const sectionId = library.key;
    const types = itemTypesFor(library.type);
    const [title, setTitle] = useState("");
    const [itemType, setItemType] = useState<SmartItemType>(initial && types.some(t => t.key === initial.itemType) ? initial.itemType : types[0].key);
    const [rules, setRules] = useState<SmartRule[]>(initial?.rules ?? []);
    const [matchAny, setMatchAny] = useState(initial?.matchAny ?? false);
    const [sort, setSort] = useState(initial?.sort ?? "");
    const [limit, setLimit] = useState("");
    const [picking, setPicking] = useState<Picking | null>(null);
    const [sorting, setSorting] = useState(false);
    const {data: catalog, isLoading: catalogLoading} = useFilterCatalog(sectionId, itemType);

    const complete = rules.filter(r => r.field && r.op && r.value !== "");
    const filter: SmartFilter = useMemo(() => ({
        sectionId,
        itemType,
        rules: complete,
        matchAny,
        sort: sort || undefined,
        limit: limit ? Math.max(1, Math.min(10000, Number(limit) || 0)) || undefined : undefined,
    }), [sectionId, itemType, JSON.stringify(complete), matchAny, sort, limit]); // eslint-disable-line react-hooks/exhaustive-deps
    const debounced = useDebounced(filter, 400);
    const {data: preview, isFetching: previewing, isError: previewFailed} = useQuery({
        queryKey: ["plex", "filter-preview", debounced],
        queryFn: () => smartApi.preview(debounced),
        staleTime: 30_000,
    });

    const save = useMutation({
        mutationFn: async () => {
            const made = kind === "playlist"
                ? await smartApi.createPlaylist(title.trim(), filter)
                : await smartApi.createCollection(title.trim(), filter);
            return made.ratingKey;
        },
        onSuccess: id => {
            void qc.invalidateQueries({queryKey: ["plex"]});
            toast.success(`Created ${kind === "playlist" ? "smart playlist" : "smart collection"} "${title.trim()}"`);
            onClose();
            if (id) router.push(kind === "playlist"
                ? {pathname: "/playlist/[id]", params: {id, title: title.trim()}}
                : {pathname: "/collection/[id]", params: {id, title: title.trim()}});
        },
        onError: e => toast.error(`Could not save: ${e instanceof Error ? e.message : String(e)}`),
    });

    const noun = kind === "playlist" ? "smart playlist" : "smart collection";
    const [sortKey, sortDir = "asc"] = sort.split(":");
    const sorts = [...(catalog?.sorts ?? []), {key: "random", title: "Randomly", defaultDirection: undefined}];
    const unit = types.find(t => t.key === itemType)?.label.toLowerCase().replace(/s$/, "") ?? "title";

    const sortList = (
            <>
                <View className="flex-row items-center gap-2">
                    <Button variant="light" pill icon="mdi:arrow-left" accessibilityLabel="Back" onPress={() => setSorting(false)}/>
                    <Text className="text-foreground text-base font-semibold">Sort by</Text>
                </View>
                <ScrollView style={{maxHeight: height * 0.55}}>
                    {[{key: "", title: "Plex's default", defaultDirection: undefined}, ...sorts].map(s => (
                        <Pressable key={s.key || "default"} className="flex-row items-center justify-between py-3 px-1" accessibilityRole="button"
                                   onPress={() => {
                                       setSort(!s.key ? "" : s.key === "random" ? "random" : `${s.key}:${s.defaultDirection ?? "asc"}`);
                                       setSorting(false);
                                   }}>
                            <Text className={s.key === sortKey ? "text-primary text-base font-medium" : "text-foreground text-base"}>{s.title}</Text>
                            {s.key === sortKey ? <Icon icon="mdi:check" color={colors.primary.DEFAULT}/> : null}
                        </Pressable>
                    ))}
                </ScrollView>
            </>
    );
    const aside = picking || sorting;

    return (
        <Sheet isOpen onClose={onClose} title={aside ? undefined : `New ${noun}`}
               actions={aside ? undefined : (
                   <>
                       <Button variant="light" onPress={onClose}>Cancel</Button>
                       <Button color="primary" isLoading={save.isPending} isDisabled={!title.trim() || previewFailed} onPress={() => save.mutate()}>Create</Button>
                   </>
               )}>
            {sorting ? sortList : <SheetBody picking={!!picking} max={height * 0.66}>
                {!picking ? (
                    <>
                        <Text className="text-default-500 text-sm">Plex keeps it up to date as {library.title} changes.</Text>
                        <Input label="Name" placeholder={kind === "playlist" ? "Unwatched 90s sci-fi" : "Added this month"} value={title}
                               onChangeText={setTitle} maxLength={200}/>
                        {types.length > 1 ? (
                            <Choice label="Contains">
                                <Tabs tabs={types.map(t => ({key: t.key, title: t.label}))} selected={itemType} onChange={k => {
                                    if (k === itemType) return;
                                    setItemType(k as SmartItemType);
                                    setRules([]);
                                    setSort("");
                                }}/>
                            </Choice>
                        ) : null}
                        <Choice label="Match">
                            <Tabs tabs={[{key: "all", title: "All of these rules"}, {key: "any", title: "Any of them"}]} selected={matchAny ? "any" : "all"}
                                  onChange={k => setMatchAny(k === "any")}/>
                        </Choice>
                    </>
                ) : null}
                <RuleEditor rules={rules} setRules={setRules} catalog={catalog} catalogLoading={catalogLoading} sectionId={sectionId} itemType={itemType}
                            picking={picking} setPicking={setPicking} addTitle="Add rule"
                            empty={`No rules yet, so every ${unit} in the library matches.`}/>
                {!picking ? (
                    <>
                        <View className="flex-row gap-2 items-end">
                            <View className="flex-1 gap-1.5">
                                <Text className="text-default-600 text-xs font-medium">Sort by</Text>
                                <Pressable onPress={() => setSorting(true)} accessibilityRole="button"
                                           className="h-11 flex-row items-center px-3 rounded-medium bg-default-100 active:bg-default-200">
                                    <Text className={`flex-1 text-sm ${sortKey ? "text-foreground" : "text-default-400"}`} numberOfLines={1}>
                                        {sorts.find(s => s.key === sortKey)?.title ?? "Plex's default"}
                                    </Text>
                                    <Icon icon="mdi:chevron-down" size={16} color={colors.default[500]}/>
                                </Pressable>
                            </View>
                            <Button variant="flat" icon={sortDir === "asc" ? "mdi:sort-ascending" : "mdi:sort-descending"}
                                    accessibilityLabel={sortDir === "asc" ? "Ascending" : "Descending"} isDisabled={!sortKey || sortKey === "random"}
                                    onPress={() => setSort(`${sortKey}:${sortDir === "asc" ? "desc" : "asc"}`)}/>
                            <View style={{width: 100}}>
                                <Input label="Limit" placeholder="No limit" keyboardType="number-pad" value={limit} onChangeText={setLimit}/>
                            </View>
                        </View>
                        <View className="gap-2" accessibilityLiveRegion="polite">
                            <View className="flex-row items-center gap-2">
                                {previewFailed ? <Text className="text-danger text-sm">Plex couldn't run these rules. Check the values.</Text>
                                    : preview ? <Text className="text-foreground text-sm"><Text className="font-semibold">{preview.total.toLocaleString()}</Text>
                                        {preview.total === 1 ? " item matches" : " items match"}</Text>
                                        : <Text className="text-default-500 text-sm">Counting…</Text>}
                                {previewing ? <ActivityIndicator size="small" color={colors.primary.DEFAULT}/> : null}
                            </View>
                            {preview?.items.length ? (
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
                                    {preview.items.map(item => (
                                        <View key={item.ratingKey} style={{width: 64}} className="gap-1">
                                            <View className="rounded-medium overflow-hidden bg-content2" style={{width: 64, height: 96}}>
                                                {item.thumb ? <Image source={art(item.thumb, 128, 192)} className="w-full h-full"/> : null}
                                            </View>
                                            <Text className="text-default-500 text-[11px]" numberOfLines={1}>{item.title}</Text>
                                        </View>
                                    ))}
                                </ScrollView>
                            ) : null}
                        </View>
                    </>
                ) : null}
            </SheetBody>}
        </Sheet>
    );
}
