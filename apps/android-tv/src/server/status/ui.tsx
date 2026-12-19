// Pieces the Status and Downloads sections of the hub share that the settings
// kit (../kit) doesn't have: a row of choices that switch what a section shows
// (a time span, Queue / History), a progress bar, figure tiles, a chart drawn
// at TV sizes (ui-native's LineChart labels are 10 dp, too small at ten
// feet), a notice, a pager, focusable lines for long panels, a QR code for a
// web address that isn't this server's, and opening another hub section.
// Nothing here takes focus by itself: the hub decides first focus.
import {type ReactNode, useState} from "react";
import {Text, View} from "react-native";
import Svg, {Line, Path} from "react-native-svg";
import {useRouter} from "expo-router";
import {colors, radius} from "@playarr/theme";
import {Button, Dialog, Focusable, focusFill, Icon, QrCode, SidePanel} from "@playarr/ui-native";
import {textStyle} from "../../Page";
import {FocusRow} from "../../tv";
import {Fact, type PanelAction} from "../kit";

/* Switching what a section shows ──────────────────────────────────────── */

/** Choices in a row, the chosen one filled; OK picks (not focus, so running along them loads nothing). */
export function Segments<K extends string>({options, value, onChange, label}: {
    options: { key: K; title: string }[];
    value: K;
    onChange: (key: K) => void;
    /** Said before the choices, such as "Show". */
    label?: string;
}) {
    return (
        <FocusRow trapRight style={{flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", paddingHorizontal: 6}}>
            {label ? <Text className="text-default-500 pr-2" style={textStyle("meta")}>{label}</Text> : null}
            {options.map(o => {
                const on = o.key === value;
                return (
                    <Focusable key={o.key} onPress={() => onChange(o.key)} rounded={radius.full} scale={1.04} look="soft"
                               accessibilityRole="tab" accessibilityState={{selected: on}} accessibilityLabel={o.title}>
                        {({focused}) => (
                            <View key={focused ? "focused" : on ? "on" : "off"} className="items-center justify-center px-4"
                                  style={{height: 38, borderRadius: radius.full,
                                      backgroundColor: on ? colors.primary.DEFAULT : focused ? "transparent" : colors.content2}}>
                                <Text style={[textStyle("meta"), {color: on ? colors.background : colors.foreground, fontWeight: on ? "700" : "500"}]}>{o.title}</Text>
                            </View>
                        )}
                    </Focusable>
                );
            })}
        </FocusRow>
    );
}

/* Figures ──────────────────────────────────────────────────────────────── */

/** A progress bar, 0–100. */
export function Bar({value, color = colors.primary.DEFAULT, height = 6}: { value: number; color?: string; height?: number }) {
    return (
        <View className="rounded-full bg-default-200 overflow-hidden" style={{height}}>
            <View className="h-full rounded-full" style={{width: `${Math.max(0, Math.min(100, value))}%`, backgroundColor: color}}/>
        </View>
    );
}

/** One figure with its label, like the web's Stat tiles. */
export function Tile({label, value, icon, hint, accent}: { label: string; value: string; icon?: string; hint?: string; accent?: boolean }) {
    return (
        <View className="flex-1 bg-content1 rounded-large border border-divider px-4 py-3 gap-0.5" style={{minWidth: 120}}>
            <View className="flex-row items-center gap-1.5">
                {icon ? <Icon icon={icon} size={16} color={colors.default[500]}/> : null}
                <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{label}</Text>
            </View>
            <Text className="font-bold" style={[textStyle("h2"), {color: accent ? colors.primary.DEFAULT : colors.foreground}]} numberOfLines={1}>{value}</Text>
            {hint ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{hint}</Text> : null}
        </View>
    );
}

/** Tiles side by side, wrapping. */
export function Tiles({children}: { children: ReactNode }) {
    return <View className="flex-row flex-wrap gap-2" style={{paddingHorizontal: 6}}>{children}</View>;
}

/** A notice across the section, such as why nothing downloads. */
export function Notice({text, icon = "mdi:alert-outline", tone = "warning", title}: { text: string; icon?: string; tone?: "warning" | "danger"; title?: string }) {
    const color = tone === "danger" ? colors.danger.DEFAULT : colors.warning.DEFAULT;
    return (
        <View className="flex-row gap-3 rounded-large px-4 py-3 border" style={{backgroundColor: `${color}1a`, borderColor: `${color}40`, marginHorizontal: 6}}>
            <Icon icon={icon} size={22} color={color}/>
            <View className="flex-1 gap-0.5">
                {title ? <Text className="text-foreground font-semibold" style={textStyle("body")}>{title}</Text> : null}
                <Text className="text-foreground" style={textStyle("meta")}>{text}</Text>
            </View>
        </View>
    );
}

/**
 * A card that takes focus without doing anything, so the D-pad can scroll to
 * what is drawn in it (a chart, figures); `onPress` when OK should do something.
 */
export function FocusCard({children, label, onPress}: { children: ReactNode; label: string; onPress?: () => void }) {
    return (
        <Focusable onPress={onPress} scale={1} rounded={radius.large} accessibilityLabel={label}>
            {({focused}) => (
                <View className="rounded-large border p-4 gap-3"
                      style={{backgroundColor: focused ? colors.content2 : colors.content1, borderColor: focused ? colors.default[300] : colors.divider}}>
                    {children}
                </View>
            )}
        </Focusable>
    );
}

/* Charts ───────────────────────────────────────────────────────────────── */

export interface ChartLine {
    name: string;
    color: string;
    values: number[];
}

/**
 * Lines over time with their latest values as a legend, a faint grid, the
 * top of the scale and the span underneath, all at TV text sizes. Focusable,
 * so a column of charts scrolls.
 */
export function ChartCard({title, lines, max: fixedMax, format = v => `${Math.round(v)}%`, since, height = 120, width = 500}: {
    title: string;
    lines: ChartLine[];
    /** A fixed top, such as 100 for percentages; otherwise it fits the data. */
    max?: number;
    format?: (v: number) => string;
    /** Under the chart's left end: "10 min ago". */
    since?: string;
    height?: number;
    /** Drawn this wide (the hub's right pane is about 560 dp); the chart stretches to the card. */
    width?: number;
}) {
    const longest = Math.max(0, ...lines.map(l => l.values.length));
    const top = fixedMax ?? Math.max(1e-9, ...lines.flatMap(l => l.values)) * 1.1;
    const x = (i: number) => (longest > 1 ? (i / (longest - 1)) * width : 0);
    const y = (v: number) => height - (Math.max(0, Math.min(top, v)) / top) * height;
    const path = (values: number[]) => values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    return (
        <FocusCard label={`${title}: ${lines.map(l => `${l.name} ${format(l.values[l.values.length - 1] ?? 0)}`).join(", ")}`}>
            <View className="flex-row items-center gap-4 flex-wrap">
                <Text className="text-foreground font-semibold flex-1" style={textStyle("body")}>{title}</Text>
                {lines.map(l => (
                    <View key={l.name} className="flex-row items-center gap-1.5">
                        <View style={{width: 10, height: 10, borderRadius: 5, backgroundColor: l.color}}/>
                        <Text className="text-default-500" style={textStyle("meta")}>{l.name}</Text>
                        <Text className="text-foreground font-semibold" style={textStyle("meta")}>{format(l.values[l.values.length - 1] ?? 0)}</Text>
                    </View>
                ))}
            </View>
            <View>
                <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
                    {[0, 0.5, 1].map(f => <Line key={f} x1={0} x2={width} y1={f * height} y2={f * height} stroke={colors.default[200]} strokeWidth={1}/>)}
                    {longest > 1 ? lines.map(l => <Path key={l.name} d={path(l.values)} stroke={l.color} strokeWidth={2.5} fill="none"/>) : null}
                </Svg>
            </View>
            <View className="flex-row justify-between">
                <Text className="text-default-500" style={textStyle("meta")}>{since ?? ""}</Text>
                <Text className="text-default-500" style={textStyle("meta")}>{`Top ${format(top)} · now`}</Text>
            </View>
        </FocusCard>
    );
}

/** Columns of values (one per day), the last one or `at` described above them. */
export function Columns({values, labels, caption, colorsOf}: {
    values: number[];
    labels: string[];
    /** The line above: what the shown column holds. */
    caption: (i: number) => ReactNode;
    /** Stacked parts of each column, bottom up, with their colours; one plain column without. */
    colorsOf?: (i: number) => { value: number; color: string }[];
}) {
    const top = Math.max(1, ...values);
    const last = values.length - 1;
    return (
        <View className="gap-2">
            <Text className="text-default-500" style={textStyle("meta")}>{caption(last)}</Text>
            <View className="flex-row items-end gap-px" style={{height: 110}}>
                {values.map((v, i) => (
                    <View key={labels[i] ?? i} className="flex-1 h-full justify-end">
                        <View className="rounded-t-sm overflow-hidden" style={{height: `${(v / top) * 100}%`, minHeight: v ? 2 : 0, flexDirection: "column-reverse"}}>
                            {colorsOf
                                ? colorsOf(i).map((p, j) => (p.value > 0 ? <View key={j} style={{flexGrow: p.value, flexBasis: 0, minHeight: 1, backgroundColor: p.color}}/> : null))
                                : <View style={{flex: 1, backgroundColor: colors.primary.DEFAULT}}/>}
                        </View>
                    </View>
                ))}
            </View>
            <View className="flex-row justify-between">
                <Text className="text-default-500" style={textStyle("meta")}>{labels[0] ?? ""}</Text>
                <Text className="text-default-500" style={textStyle("meta")}>{labels[last] ?? ""}</Text>
            </View>
        </View>
    );
}

/* Lists ────────────────────────────────────────────────────────────────── */

/**
 * Previous and Next with the page between them. Neither is ever disabled: a
 * disabled view can't hold focus, so reaching the last page with Next would
 * drop focus out of the section. At an end the press does nothing.
 */
export function Pager({page, pages, onChange}: { page: number; pages: number; onChange: (page: number) => void }) {
    if (pages <= 1) return null;
    return (
        <FocusRow trapRight style={{flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12}}>
            <Button variant="flat" icon="mdi:chevron-left" onPress={() => page > 1 && onChange(page - 1)}>Previous</Button>
            <Text className="text-default-500" style={textStyle("meta")}>{`Page ${page} of ${pages}`}</Text>
            <Button variant="flat" icon="mdi:chevron-right" onPress={() => page < pages && onChange(page + 1)}>Next</Button>
        </FocusRow>
    );
}

/**
 * A line of a long panel (a file, a log step, release notes): focusable so
 * the panel scrolls to it with the D-pad, without doing anything on OK.
 */
export function PanelLine({title, detail, right, icon, iconColor, children}: {
    title: string; detail?: string | null; right?: string; icon?: string; iconColor?: string; children?: ReactNode;
}) {
    return (
        <Focusable scale={1} rounded={radius.medium} accessibilityLabel={[title, detail].filter(Boolean).join(", ")}>
            {({focused}) => (
                <View className="rounded-medium px-3 py-2 gap-1" style={{backgroundColor: focused ? colors.content3 : colors.content2}}>
                    <View className="flex-row items-center gap-2">
                        {icon ? <Icon icon={icon} size={18} color={iconColor ?? colors.default[500]}/> : null}
                        <Text className="flex-1 text-foreground" style={textStyle("meta")} selectable>{title}</Text>
                        {right ? <Text className="text-default-500" style={textStyle("meta")}>{right}</Text> : null}
                    </View>
                    {detail ? <Text className="text-default-500" style={textStyle("meta")}>{detail}</Text> : null}
                    {children}
                </View>
            )}
        </Focusable>
    );
}

function ActionLine({action, first}: { action: PanelAction; first: boolean }) {
    const ink = action.danger ? colors.danger.DEFAULT : colors.foreground;
    return (
        <Focusable onPress={action.onPress} disabled={action.disabled} scale={1} rounded={radius.medium} look="fill" hasTVPreferredFocus={first}
                   accessibilityRole="button" accessibilityLabel={action.label} style={{opacity: action.disabled ? 0.45 : 1}}>
            {({focused}) => (
                <View key={focused ? "focused" : "rest"} className="flex-row items-center gap-3 px-3 rounded-medium"
                      style={{minHeight: 48, paddingVertical: 8, backgroundColor: focused ? "transparent" : colors.content1}}>
                    {action.icon ? <Icon icon={action.icon} size={22} color={action.danger ? ink : focused ? focusFill.ink : colors.default[500]}/> : null}
                    <View className="flex-1">
                        <Text style={[textStyle("body"), {color: focused && !action.danger ? focusFill.ink : ink}]}>{action.label}</Text>
                        {action.detail ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]}>{action.detail}</Text> : null}
                    </View>
                </View>
            )}
        </Focusable>
    );
}

/**
 * A details panel for long content: the heading and its facts, then what
 * can be done (focused first), then the long part as PanelLines, which the
 * D-pad scrolls to. The kit's DetailsPanel puts its actions last, which a
 * long list of files or log steps would push out of reach. Without actions,
 * the panel's Close button takes focus.
 */
export function LongPanel({isOpen, onClose, title, head, facts, actions, children}: {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    /** Drawn above the facts (a poster, a release name). */
    head?: ReactNode;
    facts?: { label: string; value: ReactNode }[];
    actions?: PanelAction[];
    children?: ReactNode;
}) {
    const firstEnabled = actions?.findIndex(a => !a.disabled) ?? -1;
    return (
        <SidePanel isOpen={isOpen} onClose={onClose} title={title}>
            {head}
            {facts?.length ? <View>{facts.map(f => <Fact key={f.label} label={f.label} value={f.value}/>)}</View> : null}
            {actions?.length ? (
                <View style={{gap: 6, paddingTop: 4}}>
                    {/* By place, not label: Pause turning into Resume keeps its view, and focus with it */}
                    {actions.map((a, i) => <ActionLine key={i} action={a} first={i === firstEnabled}/>)}
                </View>
            ) : null}
            {children}
        </SidePanel>
    );
}

/** A web address that isn't this server's (an indexer's page), as a QR code for a phone. */
export function LinkQrDialog({url, title = "Open on your phone", onClose}: { url: string | null; title?: string; onClose: () => void }) {
    return (
        <Dialog isOpen={!!url} onClose={onClose} title={title}>
            {url ? (
                <View className="flex-row items-center gap-5">
                    <View style={{padding: 6, borderRadius: 12, backgroundColor: colors.content2}}>
                        <QrCode value={url} size={168} accessibilityLabel={`QR code of ${url}`}/>
                    </View>
                    <View className="flex-1 gap-2">
                        <Text className="text-foreground font-semibold" style={textStyle("body")}>Scan with your phone's camera</Text>
                        <Text className="text-default-400" style={textStyle("meta")} numberOfLines={3}>{url}</Text>
                    </View>
                </View>
            ) : null}
        </Dialog>
    );
}

/* Moving around the hub ────────────────────────────────────────────────── */

/**
 * Opens another section of the hub as a new /server screen on it, so Back
 * returns here. Not by changing this screen's ?section=: the hub follows a
 * new value only, so asking for the same section twice did nothing, and the
 * row pressed went away with focus on it.
 */
export function useOpenSection() {
    const router = useRouter();
    return (section: string) => router.push({pathname: "/server", params: {section}});
}

/** Runs `fn` once a closing side panel has faded: its window holds the keys until then, so a dialog opened at once would get none. */
export function afterPanel(fn: () => void) {
    setTimeout(fn, 220);
}

/** State for a panel showing one of a list: open(x), close(), and the shown one. */
export function useShown<T>() {
    const [shown, setShown] = useState<T | null>(null);
    return {shown, open: (t: T) => setShown(t), close: () => setShown(null)};
}

/**
 * The shown one as the latest list has it, so an open panel keeps up with a
 * list that refetches (progress, "Running now"); the one opened while it is
 * no longer listed.
 */
export function fresh<T>(shown: T | null, list: readonly T[] | undefined, same: (a: T, b: T) => boolean): T | null {
    if (!shown) return null;
    return list?.find(x => same(x, shown)) ?? shown;
}
