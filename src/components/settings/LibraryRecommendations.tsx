import {Select, SelectItem, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Reorder, useDragControls} from "framer-motion";
import {useEffect, useState} from "react";
import {toast} from "sonner";
import {useLibraries} from "../../hooks/usePlex.ts";
import {libraryAdminApi, type ManagedHub} from "../../lib/smart.ts";
import {Loading, Problem, SettingsCard} from "./SettingsKit.tsx";
import {useEdgeAutoScroll} from "../../hooks/useEdgeAutoScroll.ts";

const errText = (e: unknown) => e instanceof Error ? e.message : String(e);

const PLACES = [
    {key: "recommended", label: "Library", hint: "On the library's Recommended tab"},
    {key: "own_home", label: "Your Home", hint: "On your Home in Plex apps"},
    {key: "shared_home", label: "Friends' Home", hint: "On Home for people you share the server with"},
] as const;

function HubRow({hub, onToggle, onDrop}: {
    hub: ManagedHub; onToggle: (place: typeof PLACES[number]["key"], on: boolean) => void; onDrop: () => void;
}) {
    const controls = useDragControls();
    const autoScroll = useEdgeAutoScroll({insetTop: 64});
    return (
        <Reorder.Item value={hub.identifier} dragListener={false} dragControls={controls} onDragEnd={onDrop}
                      className="list-none rounded-medium bg-content1"
                      whileDrag={{scale: 1.02, zIndex: 20, boxShadow: "0 16px 32px -12px rgba(0,0,0,0.8), 0 0 0 1px rgba(28,231,131,0.45)"}}>
            <div className="flex items-center gap-3 px-2 py-2">
                <button type="button" aria-label={`Drag to reorder ${hub.title}`} onPointerDown={e => {
                            controls.start(e);
                            autoScroll.start(e);
                        }}
                        className="w-6 self-stretch flex items-center justify-center rounded-md text-default-400 hover:text-foreground hover:bg-white/5 cursor-grab active:cursor-grabbing touch-none">
                    <Icon noobserver icon="mdi:drag-vertical" width="20"/>
                </button>
                <p className="flex-1 min-w-0 text-sm font-medium truncate">{hub.title}</p>
                {PLACES.map(p => (
                    <div key={p.key} className="w-24 flex justify-center">
                        <Switch size="sm" aria-label={`${hub.title}: ${p.hint}`} isSelected={hub[p.key]}
                                onValueChange={on => onToggle(p.key, on)}/>
                    </div>
                ))}
            </div>
        </Reorder.Item>
    );
}

/**
 * Plex's recommendation rows for one library: their order, and whether each
 * shows on the library's Recommended tab, the owner's Home and shared users'
 * Home in Plex apps.
 */
export default function LibraryRecommendations() {
    const qc = useQueryClient();
    const {data: libraries = []} = useLibraries();
    const [library, setLibrary] = useState<string | null>(null);
    const current = library ?? libraries[0]?.key ?? null;
    const queryKey = ["plex", "library-hubs", current];
    const {data: hubs, isLoading, isError, error} = useQuery({
        queryKey,
        queryFn: () => libraryAdminApi.hubs(current!),
        enabled: !!current,
        retry: false,
    });
    const [order, setOrder] = useState<string[]>([]);
    const savedOrder = (hubs ?? []).map(h => h.identifier).join("\n");
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => setOrder((hubs ?? []).map(h => h.identifier)), [savedOrder]);

    const update = useMutation({
        mutationFn: (hub: ManagedHub) => libraryAdminApi.updateHub(current!, hub.identifier, hub),
        onMutate: hub => qc.setQueryData<ManagedHub[]>(queryKey, old => old?.map(h => h.identifier === hub.identifier ? hub : h)),
        onError: e => toast.error(`Could not change the row: ${errText(e)}`),
        onSettled: () => void qc.invalidateQueries({queryKey}),
    });
    const move = useMutation({
        mutationFn: ({hub, after}: { hub: string; after: string | null }) => libraryAdminApi.moveHub(current!, hub, after),
        onError: e => toast.error(`Could not move the row: ${errText(e)}`),
        onSettled: () => void qc.invalidateQueries({queryKey}),
    });

    /** Send only the row that moved: place it after its new neighbour. */
    const dropped = (id: string) => {
        const before = (hubs ?? []).map(h => h.identifier);
        if (before.join("\n") === order.join("\n")) return;
        const at = order.indexOf(id);
        move.mutate({hub: id, after: at > 0 ? order[at - 1] : null});
    };
    const byId = new Map((hubs ?? []).map(h => [h.identifier, h]));

    return (
        <SettingsCard id="recommendations" title="Library recommendations"
                      description="The rows Plex apps show for each library, in order, and where each one appears"
                      actions={
                          <Select aria-label="Library" size="sm" className="w-48" disallowEmptySelection
                                  selectedKeys={current ? [current] : []} items={libraries}
                                  onSelectionChange={k => setLibrary(String(Array.from(k)[0] ?? ""))}>
                              {l => <SelectItem key={l.key}>{l.title}</SelectItem>}
                          </Select>
                      }>
            {!current ? <p className="text-sm text-default-500">No libraries yet.</p>
                : isLoading ? <Loading/>
                : isError ? <Problem text={`Couldn't read the library's rows: ${errText(error)}`}/>
                : !hubs?.length ? <p className="text-sm text-default-500">Plex lists no recommendation rows for this library.</p>
                : (
                    <div>
                        <div className="flex items-center gap-3 px-2 pb-1 text-xs text-default-500">
                            <span className="w-6"/>
                            <span className="flex-1">Row</span>
                            {PLACES.map(p => <span key={p.key} className="w-24 text-center" title={p.hint}>{p.label}</span>)}
                        </div>
                        <Reorder.Group axis="y" values={order} onReorder={setOrder} className="flex flex-col gap-1 -mx-2">
                            {order.map(id => {
                                const hub = byId.get(id);
                                if (!hub) return null;
                                return <HubRow key={id} hub={hub} onDrop={() => dropped(id)}
                                               onToggle={(place, on) => update.mutate({...hub, [place]: on})}/>;
                            })}
                        </Reorder.Group>
                    </div>
                )}
        </SettingsCard>
    );
}
