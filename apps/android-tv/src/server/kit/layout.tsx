// The frame of a section in the hub's right pane: its title and a line about
// it, a body that scrolls with focus (RevealScroll keeps the focused row's
// ring clear of the edges), titled groups of rows, notes, and the loading,
// failed and empty states. Nothing here takes focus by itself: a section is
// drawn as a preview while focus is still in the hub's left list, and the hub
// moves focus into it on Right or OK: into the page's body (a focus guide
// around the rows), so its first focus is a row, never a button beside the
// title that changes something on the server (Refresh, Find Plex users).
import {type ReactNode, useEffect, useRef} from "react";
import {ActivityIndicator, Text, View} from "react-native";
import {colors} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";
import {errorText} from "@playarr/app-native";
import {textStyle} from "../../Page";
import {RevealScroll} from "../../library/ui";
import {useHubSection} from "../context";
import {FocusGuide, type GuideHandle} from "../../tv";

/** Space between groups in a section's body. */
const GAP = 20;

/**
 * A section's page: title (the section's, unless given), a line under it
 * (the section's description), buttons beside the title, the scrolling body,
 * and a footer kept below it (a SaveBar).
 */
export function SectionPage({title, description, actions, footer, children}: {
    title?: string;
    description?: string;
    /** Buttons right of the title, such as Add or Refresh. */
    actions?: ReactNode;
    /** Kept under the body, outside the scroll: a SaveBar. */
    footer?: ReactNode;
    children?: ReactNode;
}) {
    const hub = useHubSection();
    const body = useRef<GuideHandle | null>(null);
    const setBody = hub?.setBody;
    useEffect(() => {
        const mine = body.current;
        if (!setBody || !mine) return;
        setBody(mine, true);
        return () => setBody(mine, false);
    }, [setBody]);
    const heading = title ?? hub?.section.title ?? "";
    const line = description ?? hub?.section.description;
    return (
        <View style={{flex: 1, gap: 12}}>
            <View style={{flexDirection: "row", alignItems: "flex-start", gap: 16, paddingHorizontal: 6}}>
                <View className="flex-1 gap-1">
                    <Text className="text-foreground font-bold" style={textStyle("h1")} numberOfLines={1}>{heading}</Text>
                    {line ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={2}>{line}</Text> : null}
                </View>
                {/* Sized to the buttons (not the title's height), so their focus rings fit them */}
                {actions ? <View style={{flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 8}}>{actions}</View> : null}
            </View>
            {/* The hub moves focus in here: the rows' last focused one, or the first */}
            <FocusGuide ref={body} autoFocus style={{flex: 1, gap: 12}}>
                <RevealScroll gap={GAP}>{children}</RevealScroll>
                {footer}
            </FocusGuide>
        </View>
    );
}

/**
 * A titled card of rows (Row, ToggleRow, ChoiceRow…), like the web's
 * SettingsCard. `right` sits beside the heading, such as a Reset button.
 */
export function Group({title, detail, right, children}: { title?: string; detail?: string; right?: ReactNode; children?: ReactNode }) {
    return (
        <View style={{gap: 6}}>
            {title || right ? (
                <View style={{flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, minHeight: 32}}>
                    <View className="flex-1">
                        {title ? <Text className="text-default-500 font-semibold" style={textStyle("meta")}>{title}</Text> : null}
                        {detail ? <Text className="text-default-500" style={textStyle("meta")}>{detail}</Text> : null}
                    </View>
                    {right ? <View style={{alignSelf: "center"}}>{right}</View> : null}
                </View>
            ) : null}
            {/* No overflow clipping: the focused row's ring reaches past it */}
            <View className="bg-content1 rounded-large border border-divider" style={{padding: 6, gap: 2}}>{children}</View>
        </View>
    );
}

/** A sentence under or between groups. `tone="warning"` for what needs attention. */
export function Note({children, tone = "default"}: { children: ReactNode; tone?: "default" | "warning" | "danger" }) {
    const color = tone === "warning" ? colors.warning.DEFAULT : tone === "danger" ? colors.danger.DEFAULT : colors.default[500];
    return <Text style={[textStyle("meta"), {color, paddingHorizontal: 12}]}>{children}</Text>;
}

/** A spinner in a section's body. The hub waits for these to go before it moves focus into the section. */
export function Loading({label}: { label?: string }) {
    const count = useHubSection()?.countLoading;
    useEffect(() => {
        if (!count) return;
        count(1);
        return () => count(-1);
    }, [count]);
    return (
        <View className="items-center justify-center gap-3 py-12">
            <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
            {label ? <Text className="text-default-500" style={textStyle("meta")}>{label}</Text> : null}
        </View>
    );
}

/** What went wrong, with Try again (not focused first: the hub decides where focus goes). */
export function Failed({title = "Something went wrong", error, onRetry}: { title?: string; error?: unknown; onRetry?: () => void }) {
    return (
        <View style={{alignItems: "center", gap: 12, paddingVertical: 40, paddingHorizontal: 24}}>
            <Icon icon="mdi:alert-circle-outline" size={40} color={colors.danger.DEFAULT}/>
            <Text className="text-foreground font-semibold text-center" style={textStyle("h2")}>{title}</Text>
            {error ? <Text className="text-default-500 text-center" style={textStyle("meta")}>{errorText(error)}</Text> : null}
            {/* In a View of its own, sized to it, so its focus ring fits the button */}
            {onRetry ? <View style={{alignSelf: "center"}}><Button color="primary" icon="mdi:refresh" onPress={onRetry}>Try again</Button></View> : null}
        </View>
    );
}

/** An empty list: an icon, a line, a sentence and buttons. */
export function Empty({icon = "mdi:tray", title, text, children}: { icon?: string; title: string; text?: string; children?: ReactNode }) {
    return (
        <View className="items-center gap-2 py-10 px-6">
            <Icon icon={icon} size={40} color={colors.default[400]}/>
            <Text className="text-foreground font-semibold text-center" style={textStyle("h2")}>{title}</Text>
            {text ? <Text className="text-default-500 text-center" style={[textStyle("meta"), {maxWidth: 420}]}>{text}</Text> : null}
            {children ? <View className="flex-row gap-3 pt-2">{children}</View> : null}
        </View>
    );
}
