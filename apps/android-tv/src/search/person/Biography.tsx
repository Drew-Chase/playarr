// A person's whole biography in a side panel. Text can't take focus, so each
// paragraph is a focusable block: Down reads on, and the panel scrolls with
// it. Back closes it.
import {Text} from "react-native";
import {colors, radius} from "@playarr/theme";
import {Focusable, SidePanel} from "@playarr/ui-native";
import {textStyle} from "../../Page";

/** About ten lines of the panel: a longer paragraph is split between sentences, so no block outgrows the screen. */
const BLOCK = 420;

function blocks(text: string): string[] {
    const out: string[] = [];
    for (const paragraph of text.split(/\n+/).map(p => p.trim()).filter(Boolean)) {
        let block = "";
        for (const sentence of paragraph.match(/[^.!?]+[.!?]*\s*/g) ?? [paragraph]) {
            if (block && block.length + sentence.length > BLOCK) {
                out.push(block.trim());
                block = "";
            }
            block += sentence;
        }
        if (block.trim()) out.push(block.trim());
    }
    return out;
}

export function Biography({name, text, isOpen, onClose}: { name: string; text: string; isOpen: boolean; onClose: () => void }) {
    const paragraphs = blocks(text);
    return (
        <SidePanel isOpen={isOpen} onClose={onClose} title={name}>
            {paragraphs.map((p, i) => (
                <Focusable key={i} rounded={radius.medium} hasTVPreferredFocus={i === 0} accessibilityRole="text">
                    {({focused}) => (
                        <Text style={[textStyle("body"), {color: focused ? colors.foreground : colors.default[600], padding: 8}]}>{p}</Text>
                    )}
                </Focusable>
            ))}
        </SidePanel>
    );
}
