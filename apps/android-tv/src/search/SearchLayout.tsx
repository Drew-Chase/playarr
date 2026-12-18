// Search's frame, as Google TV and Netflix lay it out: the field and the
// on-screen keyboard on the left (about 38% of the width), the results on the
// right in rows. The field itself takes the TV's own keyboard (OK on it), and
// the microphone button opens that keyboard too, whose mic is voice search.
// Focus starts on the keyboard's first key; Right goes to the results and Left
// from a row's first card comes back to the key left there. `ref` puts focus
// back on that key, for a result that is about to go away (a recent search
// chosen, Clear).
import {type ComponentRef, type ReactNode, type Ref, useImperativeHandle, useRef, useState} from "react";
import {TextInput, useWindowDimensions, View} from "react-native";
import {colors, radius, tv, tvFocus} from "@playarr/theme";
import {Button, Icon, Keyboard} from "@playarr/ui-native";
import {FocusGuide, FocusRow, focusTags, type GuideHandle} from "../tv";
import {Pane, type PaneHandle} from "./Pane";

/** Longer than any title; the TV's keyboard can paste more. */
const MAX_LENGTH = 80;
/**
 * Between the field and the keyboard. Each key keeps 3 dp all round for its
 * focus ring, so the keyboard is 7 × 50 + 6 × 6 = 386 dp tall: with the bar
 * (87), the field (44) and one gap it ends at 523 of a 540 dp screen. There is
 * no room for a hint under it; the mic button's label names what it does.
 */
const GAP = 6;

export interface SearchLayoutHandle {
    /** Focus the keyboard's key used last (its first key before any). */
    focusKeyboard: () => void;
}

export function SearchLayout({text, onText, children, onResultFocus, paneRef, ref, placeholder = "Titles, people", hasResults = true}: {
    text: string;
    onText: (text: string) => void;
    /** The results: Sections of the Pane. */
    children: ReactNode;
    /** Something in the results took focus. */
    onResultFocus?: () => void;
    paneRef?: Ref<PaneHandle>;
    ref?: Ref<SearchLayoutHandle>;
    placeholder?: string;
    /**
     * Whether the results have anything to focus. Without, the results pane
     * mustn't take focus itself (Android would focus the empty scroller, with
     * no ring anywhere): Right from the keyboard then stays on it.
     */
    hasResults?: boolean;
}) {
    const {width} = useWindowDimensions();
    const input = useRef<ComponentRef<typeof TextInput>>(null);
    const guide = useRef<GuideHandle>(null);
    /** The native tag of the key focused last; the first key takes focus on mount, so it is set from the start. */
    const lastKey = useRef<number | null>(null);
    const [fieldFocused, setFieldFocused] = useState(false);
    const left = Math.round(width * 0.38);
    useImperativeHandle(ref, () => ({
        focusKeyboard: () => {
            if (lastKey.current !== null) focusTags(guide.current, [lastKey.current]);
        },
    }), []);
    return (
        <View className="flex-1 flex-row bg-background">
            <View style={{width: left, paddingLeft: tv.safe.horizontal, paddingRight: 16, paddingTop: tv.nav.top, paddingBottom: tv.safe.vertical}}>
                <FocusRow style={{gap: GAP}}>
                    <View className="flex-row items-center gap-2">
                        <View className="flex-1 flex-row items-center bg-content1 px-3 gap-2"
                              style={{height: 44, borderRadius: radius.medium, borderWidth: 2, borderColor: fieldFocused ? tvFocus.ringColor : "transparent"}}>
                            <Icon icon="mdi:magnify" size={22} color={colors.primary.DEFAULT}/>
                            <TextInput ref={input} value={text} onChangeText={t => onText(t.slice(0, MAX_LENGTH))} placeholder={placeholder}
                                       placeholderTextColor={colors.default[400]} selectionColor={colors.primary.DEFAULT}
                                       autoCorrect={false} autoCapitalize="none" returnKeyType="search" maxLength={MAX_LENGTH}
                                       onFocus={() => setFieldFocused(true)} onBlur={() => setFieldFocused(false)}
                                       accessibilityLabel="Search"
                                       className="flex-1 text-foreground" style={{fontSize: 18, paddingVertical: 0}}/>
                        </View>
                        <Button size="lg" pill variant="flat" icon="mdi:microphone" accessibilityLabel="Voice search or the TV's keyboard"
                                onPress={() => input.current?.focus()}/>
                    </View>
                    <View onFocusCapture={e => {
                        const tag = (e.nativeEvent as { target?: unknown }).target;
                        if (typeof tag === "number") lastKey.current = tag;
                    }}>
                        <Keyboard value={text} onChange={t => onText(t.slice(0, MAX_LENGTH))} maxLength={MAX_LENGTH} autoFocus
                                  width={left - tv.safe.horizontal - 16}/>
                    </View>
                </FocusRow>
            </View>
            <Pane ref={paneRef} style={{flex: 1, marginTop: tv.nav.top - 12}} onFocusInside={onResultFocus} focusable={hasResults}>
                {children}
            </Pane>
            {/* Focuses the key known by its tag (focusTags); never focusable itself */}
            <FocusGuide ref={guide} pointerEvents="none" style={{position: "absolute", left: 0, top: 0, width: 1, height: 1}}/>
        </View>
    );
}
