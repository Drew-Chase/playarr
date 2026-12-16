import {useMemo, useState} from "react";
import {AnimatePresence, motion} from "framer-motion";
import {Select, SelectItem, Switch, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import CreditCard, {type CreditStatus} from "./CreditCard.tsx";
import {type CreditSort, isAppearance, type MergedCredit, sortCredits} from "../../lib/person.ts";

type KindFilter = "all" | "movie" | "tv";
type RoleFilter = "acting" | "crew";

interface FilmographyProps {
    acting: MergedCredit[];
    crew: MergedCredit[];
    statusFor: (credit: MergedCredit) => CreditStatus;
    plexKeyFor: (credit: MergedCredit) => string | undefined;
    requestingKey: string | null;
    /** Omitted when the user may not add titles. */
    onRequest?: (credit: MergedCredit) => void;
    /** Start on crew credits for people known for directing, writing, etc. */
    defaultRole?: RoleFilter;
}

export const creditKey = (c: MergedCredit) => `${c.media_type}-${c.id}`;

/** Every title, filterable by kind and role, with an animated reflow. */
export default function Filmography({acting, crew, statusFor, plexKeyFor, requestingKey, onRequest, defaultRole = "acting"}: FilmographyProps) {
    const [kind, setKind] = useState<KindFilter>("all");
    const [role, setRole] = useState<RoleFilter>(crew.length > 0 ? defaultRole : "acting");
    const [sort, setSort] = useState<CreditSort>("popular");
    const [showAppearances, setShowAppearances] = useState(false);

    const source = role === "acting" ? acting : crew;
    const appearanceCount = useMemo(() => source.filter(isAppearance).length, [source]);

    const visible = useMemo(() => {
        const filtered = source.filter(c =>
            (kind === "all" || c.media_type === kind)
            && (showAppearances || !isAppearance(c)),
        );
        return sortCredits(filtered, sort);
    }, [source, kind, sort, showAppearances]);

    const countFor = (k: KindFilter) => source.filter(c =>
        (k === "all" || c.media_type === k) && (showAppearances || !isAppearance(c)),
    ).length;

    return (
        <section className="mt-12">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-6">
                <div>
                    <h2 className="text-xl font-semibold mb-3">Filmography</h2>
                    <div className="flex flex-wrap items-center gap-4">
                        <Tabs
                            aria-label="Filter by type"
                            variant="underlined"
                            color="primary"
                            selectedKey={kind}
                            onSelectionChange={(k) => setKind(k as KindFilter)}
                            classNames={{tabList: "gap-6 p-0", tab: "px-0 h-9", cursor: "w-full"}}
                        >
                            <Tab key="all" title={<TabLabel label="All" count={countFor("all")}/>}/>
                            <Tab key="movie" title={<TabLabel label="Movies" count={countFor("movie")}/>}/>
                            <Tab key="tv" title={<TabLabel label="TV" count={countFor("tv")}/>}/>
                        </Tabs>
                        {crew.length > 0 && acting.length > 0 && (
                            <Tabs
                                aria-label="Filter by role"
                                size="sm"
                                radius="full"
                                selectedKey={role}
                                onSelectionChange={(k) => setRole(k as RoleFilter)}
                                classNames={{cursor: "bg-white/15", tabContent: "group-data-[selected=true]:text-foreground"}}
                            >
                                <Tab key="acting" title="Acting"/>
                                <Tab key="crew" title="Crew"/>
                            </Tabs>
                        )}
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                    {appearanceCount > 0 && (
                        <Switch size="sm" isSelected={showAppearances} onValueChange={setShowAppearances} classNames={{label: "text-sm text-default-600"}}>
                            Talk shows &amp; appearances
                        </Switch>
                    )}
                    <Select
                        aria-label="Sort"
                        size="sm"
                        selectedKeys={[sort]}
                        onSelectionChange={(keys) => {
                            const next = Array.from(keys)[0] as CreditSort | undefined;
                            if (next) setSort(next);
                        }}
                        className="w-40"
                        startContent={<Icon icon="mdi:sort" width="16" className="text-default-500"/>}
                    >
                        <SelectItem key="popular">Most popular</SelectItem>
                        <SelectItem key="newest">Newest</SelectItem>
                    </Select>
                </div>
            </div>

            {visible.length === 0 ? (
                <motion.p initial={{opacity: 0}} animate={{opacity: 1}} className="text-default-400 py-12 text-center">
                    Nothing here yet.
                </motion.p>
            ) : (
                <div className="grid-posters">
                    <AnimatePresence mode="popLayout">
                        {visible.map((credit, index) => (
                            <CreditCard
                                key={creditKey(credit)}
                                credit={credit}
                                index={index}
                                status={statusFor(credit)}
                                plexKey={plexKeyFor(credit)}
                                isRequesting={requestingKey === creditKey(credit)}
                                onRequest={onRequest}
                            />
                        ))}
                    </AnimatePresence>
                </div>
            )}
        </section>
    );
}

function TabLabel({label, count}: { label: string; count: number }) {
    return (
        <span className="flex items-center gap-1.5 font-semibold">
            {label}
            <span className="text-xs font-medium text-default-400 tabular-nums">{count}</span>
        </span>
    );
}
