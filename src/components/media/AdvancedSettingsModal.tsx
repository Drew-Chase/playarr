import {useEffect, useMemo, useState} from "react";
import {Button, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Spinner, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useItemSettings, useSaveItemSettings} from "../../hooks/useLibraryEdits.ts";
import type {PlexItemSetting, PlexMediaItem} from "../../lib/types.ts";

/** Settings values as strings, the form Plex takes them in; booleans as "1"/"0". */
function asString(setting: PlexItemSetting): string {
    const value = setting.value ?? setting.default ?? "";
    if (setting.type === "bool") return value === true || value === "1" || value === "true" ? "1" : "0";
    return String(value);
}

function choices(setting: PlexItemSetting): { key: string; label: string }[] {
    return (setting.enumValues ?? "").split("|").filter(Boolean).map(pair => {
        const i = pair.indexOf(":");
        return i < 0 ? {key: pair, label: pair} : {key: pair.slice(0, i), label: pair.slice(i + 1)};
    });
}

/** Settings whose effect needs a word of warning in Playarr. */
const NOTES: Record<string, string> = {
    showOrdering: "Plex renumbers seasons and episodes to this ordering; no files are renamed. Playarr matches Plex episodes to Sonarr by season and episode number, so keep this the same as the series type in Sonarr.",
    flattenSeasons: "Hiding seasons lists every episode under the show.",
};

function SettingRow({setting, value, onChange}: { setting: PlexItemSetting; value: string; onChange: (v: string) => void }) {
    const id = `item-setting-${setting.id}`;
    const options = choices(setting);
    const note = NOTES[setting.id];
    const control = options.length ? (
        <Select
            id={id}
            aria-label={setting.label}
            selectedKeys={[value]}
            onSelectionChange={(keys) => {
                const next = Array.from(keys)[0];
                if (next !== undefined) onChange(String(next));
            }}
            className="sm:w-64 shrink-0"
            size="sm"
        >
            {options.map(o => <SelectItem key={o.key}>{o.label}</SelectItem>)}
        </Select>
    ) : setting.type === "bool" ? (
        <Switch id={id} aria-label={setting.label} isSelected={value === "1"} onValueChange={(on) => onChange(on ? "1" : "0")}/>
    ) : (
        <Input
            id={id}
            aria-label={setting.label}
            value={value}
            onValueChange={(v) => onChange(setting.type === "int" ? v.replace(/[^\d-]/g, "") : v)}
            inputMode={setting.type === "int" ? "numeric" : undefined}
            className="sm:w-64 shrink-0"
            size="sm"
        />
    );

    return (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6 py-3 border-b border-white/5 last:border-0">
            <div className="flex-1 min-w-0">
                <label htmlFor={id} className="font-medium text-sm">{setting.label}</label>
                {setting.summary && <p className="text-xs text-default-500 mt-0.5">{setting.summary}</p>}
                {note && (
                    <p className="text-xs text-warning mt-1 flex gap-1">
                        <Icon icon="mdi:information-outline" width="14" className="shrink-0 mt-px"/>
                        {note}
                    </p>
                )}
            </div>
            {control}
        </div>
    );
}

/**
 * Plex's per-item advanced settings (admin only): episode ordering, seasons,
 * episode sort, auto-delete, languages and markers for shows; what Plex offers
 * for movies. The form is built from the settings the server reports.
 */
export default function AdvancedSettingsModal({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const {data: settings, isLoading, isError} = useItemSettings(item.ratingKey, true);
    const save = useSaveItemSettings(item);
    const [draft, setDraft] = useState<Record<string, string>>({});

    const original = useMemo(
        () => Object.fromEntries((settings ?? []).map(s => [s.id, asString(s)])),
        [settings],
    );
    useEffect(() => setDraft(original), [original]);

    const changes = Object.fromEntries(Object.entries(draft).filter(([k, v]) => original[k] !== v));
    const hasChanges = Object.keys(changes).length > 0;

    return (
        <Modal isOpen onClose={onClose} size="2xl" backdrop="blur" scrollBehavior="inside" isDismissable={!hasChanges}>
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-2">
                        <Icon icon="mdi:tune-variant" width="22" className="text-primary"/>
                        Advanced settings
                    </span>
                    <span className="text-sm font-normal text-default-500 truncate">{item.title}</span>
                </ModalHeader>
                <ModalBody>
                    {isLoading ? (
                        <div className="flex justify-center py-12"><Spinner/></div>
                    ) : isError ? (
                        <p className="text-sm text-danger text-center py-8">Could not load the settings from Plex.</p>
                    ) : !settings?.length ? (
                        <p className="text-sm text-default-500 text-center py-8">Plex has no advanced settings for this item.</p>
                    ) : (
                        <div>
                            {settings.map(s => (
                                <SettingRow
                                    key={s.id}
                                    setting={s}
                                    value={draft[s.id] ?? asString(s)}
                                    onChange={(v) => setDraft(d => ({...d, [s.id]: v}))}
                                />
                            ))}
                        </div>
                    )}
                </ModalBody>
                <ModalFooter className="items-center">
                    {hasChanges && <p className="text-xs text-default-500 mr-auto">Unsaved changes</p>}
                    <Button variant="light" onPress={onClose}>{hasChanges ? "Cancel" : "Close"}</Button>
                    <Button color="primary" isDisabled={!hasChanges} isLoading={save.isPending} onPress={() => save.mutate(changes, {onSuccess: onClose})}>
                        Save
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
