// Settings → Notifications on the phone, as on the web: where Playarr sends
// messages (Discord, Slack, Telegram, ntfy, Gotify, email or a webhook) and
// which events each one gets. Addresses and tokens that are secrets aren't
// sent back: they show as saved, and only what is typed replaces them.
import {useState} from "react";
import {Pressable, ScrollView, Switch, Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {notificationApi, type NotificationEvent, type NotificationTarget, type NotifyService} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, Sheet, toast} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {ago} from "../../server/ui";
import {
    Choice, confirmRemove, Divided, Editor, errorText, Fields, Line, Loading, Note, NumberInput, Problem, randomId, Screen, SecretInput, Section,
} from "./kit";

type TextKey = "url" | "secret" | "recipient" | "username" | "sender";
type TargetField = { key: TextKey; label: string; placeholder?: string; help?: string; optional?: boolean; secret?: boolean };

/** What each service needs to know. */
const SERVICES: Record<NotifyService, { name: string; icon: string; fields: TargetField[] }> = {
    discord: {name: "Discord", icon: "mdi:message-text-outline", fields: [
        {key: "url", label: "Webhook URL", placeholder: "https://discord.com/api/webhooks/…", secret: true, help: "In Discord: the channel's settings, Integrations, Webhooks."},
    ]},
    slack: {name: "Slack", icon: "mdi:slack", fields: [
        {key: "url", label: "Webhook URL", placeholder: "https://hooks.slack.com/services/…", secret: true, help: "From an incoming webhook of a Slack app."},
    ]},
    telegram: {name: "Telegram", icon: "mdi:send-outline", fields: [
        {key: "secret", label: "Bot token", secret: true, help: "From @BotFather."},
        {key: "recipient", label: "Chat ID", placeholder: "-1001234567890", help: "Of a person, group or channel the bot can write to."},
    ]},
    ntfy: {name: "ntfy", icon: "mdi:bell-ring-outline", fields: [
        {key: "recipient", label: "Topic", help: "On ntfy.sh anyone who knows the topic can read it, so pick one that is hard to guess."},
        {key: "url", label: "Server", placeholder: "https://ntfy.sh", optional: true},
        {key: "secret", label: "Access token", optional: true, secret: true},
    ]},
    gotify: {name: "Gotify", icon: "mdi:bell-badge-outline", fields: [
        {key: "url", label: "Server", placeholder: "https://gotify.example.com"},
        {key: "secret", label: "Application token", secret: true},
    ]},
    email: {name: "Email", icon: "mdi:email-outline", fields: [
        {key: "url", label: "Mail server", placeholder: "smtp.example.com"},
        {key: "username", label: "Username", optional: true},
        {key: "secret", label: "Password", optional: true, secret: true},
        {key: "sender", label: "From", placeholder: "Playarr <playarr@example.com>"},
        {key: "recipient", label: "To", placeholder: "you@example.com, someone@example.com", help: "Recipients don't see each other."},
    ]},
    webhook: {name: "Webhook", icon: "mdi:webhook", fields: [
        {key: "url", label: "URL", placeholder: "https://…", secret: true, help: "Gets a POST with JSON: event, title, message, level, timestamp and data."},
        {key: "secret", label: "Authorization header", placeholder: "Bearer …", optional: true, secret: true},
    ]},
};

const SECURITY: { value: NotificationTarget["security"]; label: string }[] = [
    {value: "tls", label: "TLS (port 465)"}, {value: "starttls", label: "STARTTLS (port 587)"}, {value: "none", label: "None (port 25)"},
];

const newTarget = (service: NotifyService, events: string[]): NotificationTarget => ({
    id: randomId(), name: SERVICES[service].name, enabled: true, service, events,
    url: "", secret: "", recipient: "", username: "", sender: "", port: 0, security: "tls",
});

/** A useful start: what needs attention or was waited for. */
const USUAL = ["request.created", "request.available", "download.failed", "service.down", "service.up", "host.alert", "update.available"];

const keyboardFor = (k: TextKey) => (k === "url" ? "url" as const : k === "recipient" || k === "sender" ? "email-address" as const : "default" as const);

function Check({on, partly, label, sub, onPress}: { on: boolean; partly?: boolean; label: string; sub?: boolean; onPress: () => void }) {
    return (
        <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{checked: partly ? "mixed" : on}}
                   className={`flex-row items-center gap-3 py-2.5 ${sub ? "pl-8 pr-4" : "px-4"}`}>
            <Icon icon={partly ? "mdi:minus-box" : on ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline"} size={22}
                  color={on || partly ? colors.primary.DEFAULT : colors.default[400]}/>
            <Text className={`flex-1 text-sm ${sub ? "text-default-600" : "text-foreground font-medium"}`}>{label}</Text>
        </Pressable>
    );
}

function EventPicker({events, chosen, onChange}: { events: NotificationEvent[]; chosen: string[]; onChange: (e: string[]) => void }) {
    const groups = [...new Set(events.map(e => e.group))].map(g => ({name: g, events: events.filter(e => e.group === g)}));
    const toggle = (keys: string[], on: boolean) => onChange(on ? [...new Set([...chosen, ...keys])] : chosen.filter(e => !keys.includes(e)));
    const all = chosen.length === events.length;
    return (
        <Section title={`Events · ${chosen.length} of ${events.length}`}
                 right={<Button size="sm" variant="light" onPress={() => onChange(all ? [] : events.map(e => e.key))}>{all ? "Clear" : "All"}</Button>}>
            <Divided>{groups.map(g => {
                const keys = g.events.map(e => e.key);
                const on = keys.filter(k => chosen.includes(k)).length;
                if (keys.length === 1) {
                    return <Check key={g.name} label={g.events[0].label} on={on === 1} onPress={() => toggle(keys, on !== 1)}/>;
                }
                return (
                    <View key={g.name} className="py-1">
                        <Check label={g.name} on={on === keys.length} partly={on > 0 && on < keys.length} onPress={() => toggle(keys, on !== keys.length)}/>
                        {g.events.map(e => (
                            <Check key={e.key} sub label={e.label} on={chosen.includes(e.key)} onPress={() => toggle([e.key], !chosen.includes(e.key))}/>
                        ))}
                    </View>
                );
            })}</Divided>
        </Section>
    );
}

function TargetEditor({initial, events, saving, onClose, onSave}: {
    initial: NotificationTarget; events: NotificationEvent[]; saving: boolean; onClose: () => void; onSave: (t: NotificationTarget) => void;
}) {
    const [t, setT] = useState(initial);
    const service = SERVICES[t.service];
    const test = useMutation({
        mutationFn: () => notificationApi.test(t),
        onSuccess: () => toast.success("Sent. Check that it arrived"),
        onError: e => toast.error(`The test failed: ${errorText(e)}`),
    });
    const saved = (f: TargetField) => !!(f.key === "url" ? f.secret && t.has_url : f.key === "secret" && t.has_secret && t.url === initial.url);
    const complete = t.name.trim() !== "" && service.fields.every(f => f.optional || t[f.key].trim() !== "" || saved(f));
    return (
        <Editor open title={service.name} onClose={onClose} saveLabel="Save" canSave={complete} saving={saving} onSave={() => onSave(t)}
                footer={<Button variant="flat" icon="mdi:send-outline" isDisabled={!complete} isLoading={test.isPending} onPress={() => test.mutate()}>Send a test</Button>}>
            <Section title="Where">
                <Fields>
                    <Input label="Name" value={t.name} onChangeText={name => setT({...t, name})}/>
                    {service.fields.map(f => {
                        const props = {
                            label: f.optional ? `${f.label} (optional)` : f.label, value: t[f.key], description: f.help, placeholder: f.placeholder,
                            onChangeText: (v: string) => setT({...t, [f.key]: v}), autoCapitalize: "none" as const, autoCorrect: false,
                            keyboardType: keyboardFor(f.key),
                        };
                        return f.secret ? <SecretInput key={f.key} {...props} saved={saved(f)}/> : <Input key={f.key} {...props}/>;
                    })}
                </Fields>
                {t.service === "email" ? (
                    <View className="border-t border-divider">
                        <Choice title="Encryption" value={t.security} options={SECURITY} onChange={security => setT({...t, security})}/>
                        <View className="border-t border-divider">
                            <Fields>
                                <NumberInput label="Port" placeholder="The usual one" optional value={t.port || null}
                                             onChange={v => setT({...t, port: Math.min(65535, Math.max(0, Math.round(v ?? 0)))})}/>
                            </Fields>
                        </View>
                    </View>
                ) : null}
            </Section>
            {t.service === "email" && t.security === "none" && t.username !== ""
                ? <Problem text="Without encryption, the password can be read on the way to the mail server."/> : null}
            <EventPicker events={events} chosen={t.events} onChange={e => setT({...t, events: e})}/>
        </Editor>
    );
}

export default function Notifications() {
    const qc = useQueryClient();
    const {data, isLoading, error, refetch, isRefetching} = useQuery({queryKey: ["notifications"], queryFn: notificationApi.get, refetchInterval: 30_000});
    const [editing, setEditing] = useState<NotificationTarget | null>(null);
    const [picking, setPicking] = useState(false);
    const save = useMutation({
        mutationFn: notificationApi.save,
        onSuccess: next => {
            qc.setQueryData(["notifications"], next);
            setEditing(null);
        },
        onError: e => toast.error(errorText(e)),
    });
    if (isLoading) return <Loading/>;
    if (!data) return <Empty title="Can't read the notifications" text={error ? errorText(error) : undefined}/>;
    const {targets, events} = data;
    const put = (t: NotificationTarget) => save.mutate(targets.some(x => x.id === t.id) ? targets.map(x => (x.id === t.id ? t : x)) : [...targets, t]);
    const summary = (t: NotificationTarget) => {
        if (!t.events.length) return "No events chosen";
        if (t.events.length === events.length) return "Every event";
        const groups = [...new Set(events.filter(e => t.events.includes(e.key)).map(e => e.group))];
        return `${t.events.length} ${t.events.length === 1 ? "event" : "events"}: ${groups.join(", ")}`;
    };
    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}>
            <Section title="Targets" right={<Button size="sm" variant="light" color="primary" icon="mdi:plus" onPress={() => setPicking(true)}>Add</Button>}>
                {targets.length ? (
                    <Divided>{targets.map(t => (
                        <Pressable key={t.id} onPress={() => setEditing(t)} accessibilityRole="button" accessibilityLabel={`Edit ${t.name}`}
                                   android_ripple={{color: colors.default[200]}}>
                            <View className="flex-row items-center gap-3 pl-4">
                                <Icon icon={SERVICES[t.service].icon} size={22} color={colors.default[500]}/>
                                <View className={`flex-1 ${t.enabled ? "" : "opacity-50"}`}>
                                    <Line title={t.name} detail={summary(t)}>
                                        {t.last ? (
                                            <Text className={`text-xs ${t.last.error ? "text-danger" : "text-default-500"}`}>
                                                {t.last.error ? `Last message failed ${ago(t.last.at)}. ${t.last.error}` : `Last message ${ago(t.last.at)}`}
                                            </Text>
                                        ) : null}
                                    </Line>
                                </View>
                                <Switch value={t.enabled} disabled={save.isPending} onValueChange={enabled => put({...t, enabled})} accessibilityLabel={`Use ${t.name}`}
                                        trackColor={{true: colors.primary.DEFAULT, false: colors.default[300]}} thumbColor={colors.foreground}/>
                                <View className="pr-2">
                                    <Button size="sm" variant="light" color="danger" pill icon="mdi:trash-can-outline" accessibilityLabel={`Delete ${t.name}`}
                                            onPress={() => confirmRemove(`Delete ${t.name}?`, "Its address and token are forgotten too.",
                                                () => save.mutate(targets.filter(x => x.id !== t.id)))}/>
                                </View>
                            </View>
                        </Pressable>
                    ))}</Divided>
                ) : <Line title="Nobody is told anything yet" detail="Add a place for messages to go."/>}
            </Section>
            <Note>Each one gets the events you choose for it.</Note>

            <Sheet isOpen={picking} onClose={() => setPicking(false)} title="Where should messages go?">
                <ScrollView style={{maxHeight: 460}}>
                    <View className="flex-row flex-wrap gap-2">
                        {(Object.keys(SERVICES) as NotifyService[]).map(s => (
                            <Pressable key={s} accessibilityRole="button" accessibilityLabel={SERVICES[s].name}
                                       className="items-center justify-center gap-2 py-4 rounded-medium bg-default-100" style={{width: "31.5%"}}
                                       onPress={() => {
                                           setPicking(false);
                                           setEditing(newTarget(s, USUAL));
                                       }}>
                                <Icon icon={SERVICES[s].icon} size={26}/>
                                <Text className="text-foreground text-xs font-medium">{SERVICES[s].name}</Text>
                            </Pressable>
                        ))}
                    </View>
                </ScrollView>
            </Sheet>
            {editing ? <TargetEditor key={editing.id} initial={editing} events={events} saving={save.isPending}
                                     onClose={() => setEditing(null)} onSave={put}/> : null}
        </Screen>
    );
}
