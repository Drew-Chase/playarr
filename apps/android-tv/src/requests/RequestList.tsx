// A list of requests (yours, or everyone's in one state) with the dialogs
// its rows open: removing or taking one back asks first, Cancel focused as
// dangerous confirms are on the TV; denying asks why with the on-screen
// keyboard, and the person who asked sees the reason. The list is a
// FocusRow, so coming back to it lands on the row left. When a row leaves
// the list after Approve, Deny, Remove or Take back, focus moves to the row
// that takes its place (or the one above, at the end), not to the top bar.
import {useEffect, useRef, useState} from "react";
import {Modal, Pressable, Text, View} from "react-native";
import type {TitleRequest} from "@playarr/core";
import {colors, tv} from "@playarr/theme";
import {Button, Dialog, FocusLayer, type FocusableHandle, Keyboard} from "@playarr/ui-native";
import {useDecideRequest} from "@playarr/app-native";
import {textStyle} from "../Page";
import {FocusRow, focusNode} from "../tv";
import {RequestRow} from "./RequestRow";

const REASON_MAX = 300;

/** Say why a request is denied; the person who asked sees it. The first key has focus. */
function DenyDialog({request, onClose}: { request: TitleRequest | null; onClose: () => void }) {
    const decide = useDecideRequest(onClose);
    const [reason, setReason] = useState("");
    const close = () => {
        setReason("");
        onClose();
    };
    return (
        <Modal visible={!!request} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
            <FocusLayer>
                <View className="flex-1 items-center justify-center">
                    <Pressable className="absolute inset-0 bg-black/70" onPress={close} accessibilityLabel="Close" focusable={false}/>
                    <View className="bg-content1 rounded-large border border-divider p-6 gap-6 flex-row" accessibilityViewIsModal>
                        <Keyboard value={reason} onChange={setReason} autoFocus maxLength={REASON_MAX} symbols={[".", ",", "'", "!", "?", "-"]}/>
                        <View className="gap-3" style={{width: 340}}>
                            <Text className="text-foreground font-semibold" style={textStyle("h2")} numberOfLines={2}>Deny {request?.title}?</Text>
                            <Text className="text-default-500" style={textStyle("meta")}>Reason (optional)</Text>
                            <View className="rounded-medium bg-content2 px-3 py-2" style={{minHeight: 96}}>
                                <Text style={[textStyle("body"), {color: reason ? colors.foreground : colors.default[500]}]} numberOfLines={4}>
                                    {reason || "Type a reason, or leave it empty"}
                                </Text>
                            </View>
                            <Text className="text-default-500" style={textStyle("meta")}>
                                {request?.user?.title ?? "The person who asked"} will see this.
                            </Text>
                            <View className="flex-1"/>
                            <View className="flex-row justify-end gap-3">
                                <Button variant="flat" onPress={close}>Cancel</Button>
                                <Button color="danger" icon="mdi:close" isLoading={decide.isPending}
                                        onPress={() => request && decide.mutate({kind: "deny", request, reason: reason.trim()}, {onSuccess: () => setReason("")})}>
                                    Deny
                                </Button>
                            </View>
                        </View>
                    </View>
                </View>
            </FocusLayer>
        </Modal>
    );
}

export function RequestList({requests, manage, focusFirst}: {
    requests: TitleRequest[];
    /** Everyone's requests, for people who may approve them. */
    manage?: boolean;
    /** The first row takes focus when it appears. */
    focusFirst?: boolean;
}) {
    const [denying, setDenying] = useState<TitleRequest | null>(null);
    const [removing, setRemoving] = useState<TitleRequest | null>(null);
    const remove = useDecideRequest(() => setRemoving(null));
    // The row acted on, and where it was, so focus can move on once it's gone
    const acted = useRef<{ id: TitleRequest["id"]; index: number } | null>(null);
    const rows = useRef(new Map<TitleRequest["id"], FocusableHandle>()).current;
    const act = (request: TitleRequest) => {
        acted.current = {id: request.id, index: requests.findIndex(r => r.id === request.id)};
    };
    useEffect(() => {
        const was = acted.current;
        if (!was || requests.some(r => r.id === was.id)) return;
        acted.current = null;
        const next = requests[Math.min(was.index, requests.length - 1)];
        if (next) focusNode(rows.get(next.id));
    }, [requests, rows]);
    // Your own waiting request is taken back; a decided one leaves the list
    const own = !manage;
    return (
        <>
            <FocusRow style={{paddingHorizontal: tv.safe.horizontal - 8, gap: 4}}>
                {requests.map((r, i) => (
                    <RequestRow key={r.id} request={r} manage={manage} hasTVPreferredFocus={focusFirst && i === 0}
                                onApprove={act}
                                onDeny={d => {
                                    act(d);
                                    setDenying(d);
                                }}
                                onRemove={d => {
                                    act(d);
                                    setRemoving(d);
                                }}
                                focusRef={node => {
                                    if (node) rows.set(r.id, node);
                                    else rows.delete(r.id);
                                }}/>
                ))}
            </FocusRow>
            <Dialog isOpen={!!removing} onClose={() => setRemoving(null)}
                    title={removing ? own ? `Take back your request for ${removing.title}?` : `Remove the request for ${removing.title}?` : ""}
                    message={own ? "It leaves the list and won't be added." : "It leaves the list. The title stays wherever it was added."}
                    actions={[
                        {label: own ? "Keep it" : "Cancel", onPress: () => setRemoving(null), focusFirst: true},
                        {
                            label: own ? "Take back" : "Remove", primary: true, danger: true, isLoading: remove.isPending,
                            onPress: () => removing && remove.mutate({kind: "remove", request: removing}),
                        },
                    ]}/>
            <DenyDialog request={denying} onClose={() => setDenying(null)}/>
        </>
    );
}
