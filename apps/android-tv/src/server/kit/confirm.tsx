// Asking before something dangerous (deleting a user, a role, a client or an
// indexer; restarting; installing an update): a ui-native Dialog whose Cancel
// has focus first, so a stray OK never does it.
import {type ReactNode, useCallback, useState} from "react";
import {Dialog} from "@playarr/ui-native";

export interface ConfirmOptions {
    title: string;
    message?: string;
    /** The button that does it: "Delete", "Restart"… */
    confirmLabel: string;
    /** Drawn red (the default); false for something merely important. */
    danger?: boolean;
    onConfirm: () => void;
}

/** A confirm dialog, open while `options` is set; Cancel is focused first. */
export function ConfirmDialog({options, onClose, busy}: { options: ConfirmOptions | null; onClose: () => void; busy?: boolean }) {
    return (
        <Dialog isOpen={!!options} onClose={onClose} title={options?.title ?? ""} message={options?.message}
                actions={options ? [
                    {label: "Cancel", onPress: onClose, focusFirst: true},
                    {
                        label: options.confirmLabel, primary: true, danger: options.danger ?? true, isLoading: busy,
                        onPress: () => {
                            onClose();
                            options.onConfirm();
                        },
                    },
                ] : []}/>
    );
}

/**
 * `ask(options)` opens the confirm; draw `dialog` once in the component.
 *
 *     const confirm = useConfirm();
 *     confirm.ask({title: "Delete this role?", confirmLabel: "Delete", onConfirm: () => remove.mutate(id)});
 *     return <>…{confirm.dialog}</>;
 */
export function useConfirm(): { ask: (options: ConfirmOptions) => void; dialog: ReactNode } {
    const [options, setOptions] = useState<ConfirmOptions | null>(null);
    const ask = useCallback((o: ConfirmOptions) => setOptions(o), []);
    return {ask, dialog: <ConfirmDialog options={options} onClose={() => setOptions(null)}/>};
}
