// Settings › Notifications on the TV, the phone's Notifications
// (apps/mobile/src/settings/clients/Notifications.tsx): where Playarr sends
// messages (Discord, Slack, Telegram, ntfy, Gotify, email or a webhook) and
// which events each gets. OK on a target opens its details: edit, turn on or
// off, delete. Addresses and tokens that are secrets aren't sent back: they
// show as saved, and only what is typed replaces them. A test message goes
// only when Send a test is pressed. Push notifications to phones aren't
// here: a TV can't get them.
import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {notificationApi, type NotificationEvent, type NotificationTarget, type NotifyService} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, SidePanel, toast} from "@playarr/ui-native";
import {
    ago, errorText, MAIL_SECURITY, newNotifyTarget, NOTIFY_SERVICES, notifyEventsSummary, notifyFieldSaved, type NotifyTextKey, notifyTargetComplete,
    USUAL_EVENTS,
} from "@playarr/app-native";
import {ChoiceRow, DetailsPanel, Empty, Failed, Group, ListRow, Loading, Note, NumberRow, Row, SectionPage, TextRow, useConfirm} from "../kit";
import type {TextKind} from "../kit";
import {CheckRow, Editor} from "../services/ui";

const kindFor = (k: NotifyTextKey): TextKind => (k === "url" ? "url" : k === "recipient" || k === "sender" ? "email" : k === "secret" ? "key" : "text");

function EventPicker({events, chosen, onChange}: { events: NotificationEvent[]; chosen: string[]; onChange: (e: string[]) => void }) {
    const groups = [...new Set(events.map(e => e.group))].map(g => ({name: g, events: events.filter(e => e.group === g)}));
    const toggle = (keys: string[], on: boolean) => onChange(on ? [...new Set([...chosen, ...keys])] : chosen.filter(e => !keys.includes(e)));
    const all = chosen.length === events.length;
    return (
        <Group title={`Events · ${chosen.length} of ${events.length}`} detail="OK on a group ticks all of it">
            <Row label={all ? "Clear all" : "Tick all"} icon={all ? "mdi:checkbox-blank-off-outline" : "mdi:checkbox-multiple-marked-outline"} chevron={false}
                 onPress={() => onChange(all ? [] : events.map(e => e.key))}/>
            {groups.flatMap(g => {
                const keys = g.events.map(e => e.key);
                const on = keys.filter(k => chosen.includes(k)).length;
                if (keys.length === 1) return [<CheckRow key={g.name} label={g.events[0].label} on={on === 1} onPress={() => toggle(keys, on !== 1)}/>];
                return [
                    <CheckRow key={g.name} label={g.name} on={on === keys.length} partly={on > 0 && on < keys.length} onPress={() => toggle(keys, on !== keys.length)}/>,
                    ...g.events.map(e => (
                        <CheckRow key={e.key} indent label={e.label} on={chosen.includes(e.key)} onPress={() => toggle([e.key], !chosen.includes(e.key))}/>
                    )),
                ];
            })}
        </Group>
    );
}

function TargetEditor({initial, isNew, events, saving, onClose, onSave}: {
    initial: NotificationTarget; isNew: boolean; events: NotificationEvent[]; saving: boolean; onClose: () => void; onSave: (t: NotificationTarget) => void;
}) {
    const [t, setT] = useState(initial);
    const service = NOTIFY_SERVICES[t.service];
    const test = useMutation({
        mutationFn: () => notificationApi.test(t),
        onSuccess: () => toast.success("Sent. Check that it arrived"),
        onError: e => toast.error(`The test failed: ${errorText(e)}`),
    });
    const complete = notifyTargetComplete(t, initial);
    return (
        <Editor title={isNew ? `New ${service.name} target` : t.name || service.name} subtitle={service.name} onClose={onClose}
                dirty={isNew || JSON.stringify(t) !== JSON.stringify(initial)} canSave={complete} saving={saving} onSave={() => onSave(t)}
                problem={complete ? null : "Fill in the name and what the service needs"}
                extra={<Button variant="flat" icon="mdi:send-outline" isDisabled={!complete} onPress={() => !test.isPending && test.mutate()}>
                    {test.isPending ? "Sending…" : "Send a test"}
                </Button>}>
            <Group title="Where">
                <TextRow label="Name" value={t.name} canBeEmpty={false} onChange={name => setT({...t, name})}/>
                {service.fields.map(f => (
                    <TextRow key={f.key} label={f.optional ? `${f.label} (optional)` : f.label} detail={f.help} placeholder={f.placeholder}
                             kind={kindFor(f.key)} secret={f.secret} saved={f.secret ? notifyFieldSaved(t, initial, f) : undefined}
                             value={t[f.key]} what={`the ${f.label.toLowerCase()}`} onChange={v => setT({...t, [f.key]: v})}/>
                ))}
                {t.service === "email" ? (
                    <>
                        <ChoiceRow label="Encryption" value={t.security} options={MAIL_SECURITY} onChange={security => setT({...t, security})}/>
                        <NumberRow label="Port" value={t.port || null} optional empty="The usual one" min={0} max={65535}
                                   onChange={v => setT({...t, port: Math.min(65535, Math.max(0, Math.round(v ?? 0)))})}/>
                    </>
                ) : null}
            </Group>
            {t.service === "email" && t.security === "none" && t.username !== ""
                ? <Note tone="warning">Without encryption, the password can be read on the way to the mail server.</Note> : null}
            <EventPicker events={events} chosen={t.events} onChange={e => setT({...t, events: e})}/>
        </Editor>
    );
}

export default function Notifications() {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const {data, isLoading, error, refetch} = useQuery({queryKey: ["notifications"], queryFn: notificationApi.get, refetchInterval: 30_000});
    const [editing, setEditing] = useState<{ t: NotificationTarget; isNew: boolean } | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    const [picking, setPicking] = useState(false);
    const save = useMutation({
        mutationFn: notificationApi.save,
        onSuccess: next => {
            qc.setQueryData(["notifications"], next);
            setEditing(null);
            toast.success("Notifications saved");
        },
        onError: e => toast.error(errorText(e)),
    });
    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!data) return <SectionPage><Failed title="Can't read the notifications" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const {targets, events} = data;
    const put = (t: NotificationTarget) => !save.isPending && save.mutate(targets.some(x => x.id === t.id) ? targets.map(x => (x.id === t.id ? t : x)) : [...targets, t]);
    const target = targets.find(t => t.id === open);
    // The panel's action rows are keyed by label: keep them the same while it is open
    const later = (fn: () => void) => {
        setOpen(null);
        setTimeout(fn, 200);
    };

    return (
        <SectionPage>
            <Group title="Targets" detail="Each one gets the events you choose for it">
                <Row label="Add a target" icon="mdi:plus" detail="Discord, Slack, Telegram, ntfy, Gotify, email or a webhook" onPress={() => setPicking(true)}/>
                {targets.length ? targets.map(t => (
                    <ListRow key={t.id} title={t.name} icon={NOTIFY_SERVICES[t.service].icon}
                             iconColor={t.enabled ? undefined : colors.default[400]} subtitle={notifyEventsSummary(t, events)}
                             meta={[t.last ? (t.last.error ? `Last message failed ${ago(t.last.at)}` : `Last message ${ago(t.last.at)}`) : null]}
                             status={!t.enabled ? {label: "Off"} : t.last?.error ? {label: "Failed", tone: "danger"} : undefined}
                             onPress={() => setOpen(t.id)}/>
                )) : <Empty icon="mdi:bell-off-outline" title="Nobody is told anything yet" text="Add a place for messages to go."/>}
            </Group>

            <DetailsPanel isOpen={!!target} onClose={() => setOpen(null)} title={target?.name ?? ""}
                          facts={target ? [
                              {label: "Service", value: NOTIFY_SERVICES[target.service].name},
                              {label: "Events", value: notifyEventsSummary(target, events)},
                              ...(target.last ? [{label: "Last message", value: target.last.error ? `Failed ${ago(target.last.at)}. ${target.last.error}` : ago(target.last.at)}] : []),
                          ] : []}
                          actions={target ? [
                              {label: "Edit", icon: "mdi:pencil-outline", onPress: () => later(() => setEditing({t: target, isNew: false}))},
                              {label: "Use this target", icon: target.enabled ? "mdi:toggle-switch" : "mdi:toggle-switch-off-outline",
                                  detail: target.enabled ? "On: OK turns it off" : "Off: OK turns it on", onPress: () => put({...target, enabled: !target.enabled})},
                              {label: "Delete", icon: "mdi:trash-can-outline", danger: true, onPress: () => later(() => confirm.ask({
                                  title: `Delete ${target.name}?`, message: "Its address and token are forgotten too.", confirmLabel: "Delete",
                                  onConfirm: () => save.mutate(targets.filter(x => x.id !== target.id)),
                              }))},
                          ] : []}/>

            <SidePanel isOpen={picking} onClose={() => setPicking(false)} title="Where should messages go?">
                {(Object.keys(NOTIFY_SERVICES) as NotifyService[]).map((s, i) => (
                    <Row key={s} label={NOTIFY_SERVICES[s].name} icon={NOTIFY_SERVICES[s].icon} hasTVPreferredFocus={i === 0}
                         onPress={() => {
                             setPicking(false);
                             setTimeout(() => setEditing({t: newNotifyTarget(s, USUAL_EVENTS), isNew: true}), 200);
                         }}/>
                ))}
            </SidePanel>
            {editing ? (
                <TargetEditor key={editing.t.id} initial={editing.t} isNew={editing.isNew} events={events} saving={save.isPending}
                              onClose={() => setEditing(null)} onSave={put}/>
            ) : null}
            {confirm.dialog}
        </SectionPage>
    );
}
