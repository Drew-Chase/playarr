// Explicit saves, where the phone has a Save button: a bar under the section
// that shows while its edit buffer differs from what is saved, with Discard
// and Save. It tells the hub too, which then keeps the section on screen
// (no previews of others) and asks before leaving it.
import {Text, View} from "react-native";
import {colors} from "@playarr/theme";
import {Button} from "@playarr/ui-native";
import {textStyle} from "../../Page";
import {useReportDirty} from "../context";

/** "Unsaved changes" with Discard and Save, while `dirty` (or saving); nothing otherwise. */
export function SaveBar({dirty, saving, onSave, onDiscard, label = "Save", canSave = true, problem}: {
    dirty: boolean;
    saving?: boolean;
    onSave: () => void;
    onDiscard: () => void;
    label?: string;
    /** Off while the edits can't be saved (a required field is empty); `problem` says why. */
    canSave?: boolean;
    problem?: string;
}) {
    useReportDirty(dirty);
    if (!dirty && !saving) return null;
    return (
        <View className="flex-row items-center gap-3 rounded-large border border-divider bg-content2 px-4 py-2">
            <Text style={[textStyle("meta"), {flex: 1, color: problem ? colors.danger.DEFAULT : colors.warning.DEFAULT}]} numberOfLines={2}>
                {problem ?? "Unsaved changes"}
            </Text>
            <Button variant="flat" isDisabled={saving} onPress={onDiscard}>Discard</Button>
            <Button color="primary" icon="mdi:content-save-outline" isLoading={saving} isDisabled={!canSave} onPress={onSave}>{label}</Button>
        </View>
    );
}
