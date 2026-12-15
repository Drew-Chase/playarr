import {Button, Chip, Switch, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {motion, Reorder, useDragControls} from "framer-motion";
import {useEffect} from "react";
import type {PointerEvent as ReactPointerEvent, ReactNode} from "react";
import {Link} from "react-router-dom";
import {useEdgeAutoScroll} from "../../hooks/useEdgeAutoScroll.ts";
import {arrange, HOME_ROWS, useDraftOrder, usePreferences, useSavePreference} from "../../lib/preferences.ts";

/** Fixed nav bar (64px) plus the sticky edit bar. */
const TOP_INSET = 64 + 72;

/** Rows that expand into several titled rows (one per genre, collection…); the rest repeat the row title. */
const GROUPS = new Set(["collections", "recommendations", "genres", "discover-genres"]);

function EditableRow({id, title, discover, hidden, children, onToggle, onDrop, onGrab}: {
    id: string;
    title: string;
    discover?: boolean;
    hidden: boolean;
    children: ReactNode;
    onToggle: (show: boolean) => void;
    onDrop: () => void;
    onGrab: (e: ReactPointerEvent) => void;
}) {
    const controls = useDragControls();
    return (
        <Reorder.Item
            value={id}
            dragListener={false}
            dragControls={controls}
            onDragEnd={onDrop}
            className="relative list-none rounded-2xl bg-content1/80 ring-1 ring-white/[0.08] overflow-hidden"
            whileDrag={{scale: 1.01, zIndex: 30, boxShadow: "0 28px 56px -20px rgba(0,0,0,0.9), 0 0 0 1px rgba(28,231,131,0.5)"}}
        >
            <div className={`flex items-center gap-3 px-2 py-2 ${hidden ? "" : "border-b border-white/[0.06]"}`}>
                <button
                    type="button"
                    aria-label={`Drag to reorder ${title}`}
                    onPointerDown={e => {
                        controls.start(e);
                        onGrab(e);
                    }}
                    className="w-9 h-9 shrink-0 flex items-center justify-center rounded-lg text-default-400 hover:text-foreground hover:bg-white/5 cursor-grab active:cursor-grabbing touch-none"
                >
                    <Icon noobserver icon="mdi:drag" width="22"/>
                </button>
                <div className={`flex-1 min-w-0 flex items-center gap-2 ${hidden ? "opacity-50" : ""}`}>
                    <p className="font-semibold truncate">{title}</p>
                    {discover && <Chip size="sm" variant="flat" className="h-5 text-[10px] shrink-0">Discover</Chip>}
                    {hidden && <span className="text-xs text-default-500 shrink-0">Hidden</span>}
                </div>
                <Tooltip content={hidden ? "Show on Home" : "Hide from Home"} delay={400} closeDelay={0}>
                    <div className="pr-2">
                        <Switch size="sm" aria-label={`Show ${title}`} isSelected={!hidden} onValueChange={onToggle}/>
                    </div>
                </Tooltip>
            </div>
            {!hidden && (
                // A preview of the real row: capped, faded and not clickable while editing
                <div className="relative max-h-[240px] overflow-hidden pointer-events-none select-none"
                     aria-hidden ref={el => el?.setAttribute("inert", "")}>
                    <div className={`peer pt-4 [&_section]:mb-4 ${GROUPS.has(id) ? "" : "[&>section:first-child>div:first-child]:hidden [&>div>section>div:first-child]:hidden"}`}>
                        {children}
                    </div>
                    <p className="hidden peer-empty:flex items-center gap-2 px-5 py-5 text-sm text-default-500">
                        <Icon noobserver icon="mdi:information-outline" width="16"/>
                        Nothing to show in this row right now.
                    </p>
                    <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-content1 to-transparent"/>
                </div>
            )}
        </Reorder.Item>
    );
}

/**
 * Home in edit mode: every row with a drag handle and a switch, in the
 * user's order. Changes save as soon as a row is dropped or switched.
 */
export default function HomeEditor({rows, onDone}: { rows: Record<string, ReactNode>; onDone: () => void }) {
    const {home, hasHome} = usePreferences();
    const save = useSavePreference("home");
    const saved = arrange(HOME_ROWS, r => r.id, home.order).map(r => r.id);
    const {order, setOrder, ref} = useDraftOrder(saved);
    const autoScroll = useEdgeAutoScroll({insetTop: TOP_INSET});
    const byId = new Map(HOME_ROWS.map(r => [r.id, r]));
    const persist = (hidden = home.hidden) => save.mutate({order: ref.current, hidden});
    const shown = order.filter(id => !home.hidden.includes(id)).length;
    // Opened from the user menu while Home was scrolled: start at the top
    useEffect(() => {
        window.scrollTo({top: 0});
    }, []);

    return (
        <div className="pb-16">
            <div className="sticky top-16 z-[15] px-4 md:px-8 lg:px-12 py-3 bg-background/85 backdrop-blur-xl border-b border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary/15 text-primary ring-1 ring-primary/30 flex items-center justify-center shrink-0">
                        <Icon noobserver icon="mdi:view-dashboard-edit-outline" width="20"/>
                    </div>
                    <div className="flex-1 min-w-[200px]">
                        <p className="font-bold leading-tight">Customize Home</p>
                        <p className="text-xs text-default-500">
                            Drag <Icon noobserver icon="mdi:drag" width="13" className="align-[-2px]"/> to reorder rows and switch off the ones you don't want.
                            {" "}{shown} of {order.length} rows shown. Changes save as you go.
                        </p>
                    </div>
                    <Button as={Link} to="/server/customize" size="sm" variant="light"
                            startContent={<Icon noobserver icon="mdi:format-list-bulleted" width="16"/>}>
                        List view
                    </Button>
                    <Button size="sm" variant="flat" isDisabled={!hasHome} onPress={() => save.mutate(null)}
                            startContent={<Icon noobserver icon="mdi:restore" width="16"/>}>
                        Reset
                    </Button>
                    <Button size="sm" color="primary" className="font-semibold text-black" onPress={onDone}
                            startContent={<Icon noobserver icon="mdi:check" width="16"/>}>
                        Done
                    </Button>
                </div>
            </div>

            <motion.div initial={{opacity: 0, y: 12}} animate={{opacity: 1, y: 0}} transition={{duration: 0.25}}>
                    <Reorder.Group axis="y" values={order} onReorder={setOrder}
                                   className="flex flex-col gap-4 px-4 md:px-8 lg:px-12 pt-6 m-0">
                        {order.map(id => {
                            const row = byId.get(id);
                            if (!row) return null;
                            const hidden = home.hidden.includes(id);
                            return (
                                <EditableRow key={id} id={id} title={row.title} discover={row.discover} hidden={hidden}
                                             onDrop={() => persist()} onGrab={autoScroll.start}
                                             onToggle={on => persist(on ? home.hidden.filter(h => h !== id) : [...home.hidden, id])}>
                                    {rows[id]}
                                </EditableRow>
                            );
                        })}
                    </Reorder.Group>
            </motion.div>
        </div>
    );
}
