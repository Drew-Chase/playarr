import {Button, Chip, Switch, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {Reorder, useDragControls} from "framer-motion";
import type {ReactNode} from "react";
import {Link} from "react-router-dom";
import {useLibraries} from "../../hooks/usePlex.ts";
import {useEdgeAutoScroll} from "../../hooks/useEdgeAutoScroll.ts";
import {arrange, HOME_ROWS, useDraftOrder, useSavePreference, usePreferences} from "../../lib/preferences.ts";
import {Loading, SettingsCard} from "./SettingsKit.tsx";

const LIBRARY_ICON: Record<string, string> = {
    movie: "mdi:movie-open-outline",
    show: "mdi:television-classic",
    artist: "mdi:music",
    photo: "mdi:image-multiple-outline",
};

/** One draggable row: handle, icon, name, then the row's own controls. */
function Row({id, icon, title, hint, dimmed, children, onDrop}: {
    id: string; icon: string; title: string; hint?: ReactNode; dimmed?: boolean; children: ReactNode; onDrop: () => void;
}) {
    const controls = useDragControls();
    // Scroll the page while the row is held near the top (below the nav bar) or bottom
    const autoScroll = useEdgeAutoScroll({insetTop: 64});
    return (
        <Reorder.Item value={id} dragListener={false} dragControls={controls} onDragEnd={onDrop}
                      className="list-none rounded-medium bg-content1"
                      whileDrag={{scale: 1.02, zIndex: 20, boxShadow: "0 16px 32px -12px rgba(0,0,0,0.8), 0 0 0 1px rgba(28,231,131,0.45)"}}>
            <div className="flex items-center gap-3 px-2 py-2">
                <button type="button" aria-label={`Drag to reorder ${title}`} onPointerDown={e => {
                            controls.start(e);
                            autoScroll.start(e);
                        }}
                        className="w-6 self-stretch flex items-center justify-center rounded-md text-default-400 hover:text-foreground hover:bg-white/5 cursor-grab active:cursor-grabbing touch-none">
                    <Icon noobserver icon="mdi:drag-vertical" width="20"/>
                </button>
                <Icon noobserver icon={icon} width="20" className={dimmed ? "text-default-400" : "text-default-600"}/>
                <div className={`flex-1 min-w-0 ${dimmed ? "opacity-50" : ""}`}>
                    <p className="text-sm font-medium truncate">{title}</p>
                    {hint && <p className="text-xs text-default-500 truncate">{hint}</p>}
                </div>
                {children}
            </div>
        </Reorder.Item>
    );
}

function NavigationCard() {
    const {data: libraries, isLoading} = useLibraries();
    const {navigation, hasNavigation} = usePreferences();
    const save = useSavePreference("navigation");
    const saved = arrange(libraries ?? [], l => l.key, navigation.order).map(l => l.key);
    const {order, setOrder, ref} = useDraftOrder(saved);
    const byKey = new Map((libraries ?? []).map(l => [l.key, l]));
    const persist = (next: Partial<typeof navigation>) => save.mutate({...navigation, order: ref.current, ...next});
    const toggle = (list: string[], key: string, on: boolean) => on ? [...new Set([...list, key])] : list.filter(k => k !== key);

    return (
        <SettingsCard id="navigation" title="Libraries in the navigation"
                      description="Drag to reorder. Pinned libraries get their own button in the top bar; the rest sit in the Movies and TV Shows menus."
                      actions={<Button size="sm" variant="light" isDisabled={!hasNavigation} onPress={() => save.mutate(null)}>Reset</Button>}>
            {isLoading ? <Loading/> : !libraries?.length ? (
                <p className="text-sm text-default-500">No libraries to arrange.</p>
            ) : (
                <Reorder.Group axis="y" values={order} onReorder={setOrder} className="flex flex-col gap-1 -mx-2">
                    {order.map(key => {
                        const lib = byKey.get(key);
                        if (!lib) return null;
                        const hidden = navigation.hidden.includes(key);
                        const pinned = navigation.pinned.includes(key);
                        return (
                            <Row key={key} id={key} icon={LIBRARY_ICON[lib.type] ?? "mdi:folder-outline"} title={lib.title}
                                 hint={hidden ? "Hidden from the navigation" : pinned ? "Pinned to the top bar" : undefined}
                                 dimmed={hidden} onDrop={() => persist({})}>
                                <Tooltip content={pinned ? "Unpin" : "Pin to the top bar"}>
                                    <Button isIconOnly size="sm" variant="light" isDisabled={hidden}
                                            aria-label={pinned ? `Unpin ${lib.title}` : `Pin ${lib.title}`} aria-pressed={pinned}
                                            className={pinned ? "text-primary" : "text-default-500"}
                                            onPress={() => persist({pinned: toggle(navigation.pinned, key, !pinned)})}>
                                        <Icon noobserver icon={pinned ? "mdi:pin" : "mdi:pin-outline"} width="18"/>
                                    </Button>
                                </Tooltip>
                                <Switch size="sm" aria-label={`Show ${lib.title}`} isSelected={!hidden}
                                        onValueChange={on => persist({hidden: toggle(navigation.hidden, key, !on)})}/>
                            </Row>
                        );
                    })}
                </Reorder.Group>
            )}
        </SettingsCard>
    );
}

function HomeCard() {
    const {home, hasHome} = usePreferences();
    const save = useSavePreference("home");
    const saved = arrange(HOME_ROWS, r => r.id, home.order).map(r => r.id);
    const {order, setOrder, ref} = useDraftOrder(saved);
    const byId = new Map(HOME_ROWS.map(r => [r.id, r]));
    const persist = (hidden = home.hidden) => save.mutate({order: ref.current, hidden});

    return (
        <SettingsCard id="home" title="Home rows"
                      description={<>Drag to reorder the rows on Home, and switch off the ones you don't want. You can also <Link to="/?edit=1" className="text-primary hover:underline">customize Home in place</Link>, with a preview of each row.</>}
                      actions={<div className="flex gap-1">
                          <Button as={Link} to="/?edit=1" size="sm" variant="flat" startContent={<Icon noobserver icon="mdi:view-dashboard-edit-outline" width="16"/>}>Edit on Home</Button>
                          <Button size="sm" variant="light" isDisabled={!hasHome} onPress={() => save.mutate(null)}>Reset</Button>
                      </div>}>
            <Reorder.Group axis="y" values={order} onReorder={setOrder} className="flex flex-col gap-1 -mx-2">
                {order.map(id => {
                    const row = byId.get(id);
                    if (!row) return null;
                    const hidden = home.hidden.includes(id);
                    return (
                        <Row key={id} id={id} icon={row.discover ? "mdi:compass-outline" : "mdi:view-carousel-outline"}
                             title={row.title} dimmed={hidden} onDrop={() => persist()}
                             hint={row.discover ? <Chip size="sm" variant="flat" className="h-4 text-[10px]">Discover</Chip> : undefined}>
                            <Switch size="sm" aria-label={`Show ${row.title}`} isSelected={!hidden}
                                    onValueChange={on => persist(on ? home.hidden.filter(h => h !== id) : [...home.hidden, id])}/>
                        </Row>
                    );
                })}
            </Reorder.Group>
        </SettingsCard>
    );
}

/** Server › Home & navigation: what each user sees, saved to their account. */
export default function CustomizePage() {
    return (
        <div className="flex flex-col gap-5 max-w-2xl">
            <NavigationCard/>
            <HomeCard/>
        </div>
    );
}
