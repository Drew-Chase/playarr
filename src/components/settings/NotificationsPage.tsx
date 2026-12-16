import {Button, Checkbox, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Switch, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {formatDistanceToNowStrict} from "date-fns";
import {useState} from "react";
import {toast} from "sonner";
import {notificationApi, type NotificationEvent, type NotificationTarget, type NotifyService} from "../../lib/notifications.ts";
import {Loading, Problem, SettingsCard} from "./SettingsKit.tsx";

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

const newTarget = (service: NotifyService, events: string[]): NotificationTarget => ({
    id: crypto.randomUUID(), name: SERVICES[service].name, enabled: true, service, events,
    url: "", secret: "", recipient: "", username: "", sender: "", port: 0, security: "tls",
});

/** A useful start: what needs attention or was waited for. */
const USUAL = ["request.created", "request.available", "download.failed", "service.down", "service.up", "host.alert", "update.available"];

function ServicePicker({onPick, onClose}: { onPick: (s: NotifyService) => void; onClose: () => void }) {
    return (
        <Modal isOpen onClose={onClose} size="lg" backdrop="blur">
            <ModalContent>
                <ModalHeader>Where should messages go?</ModalHeader>
                <ModalBody className="pb-6">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {(Object.keys(SERVICES) as NotifyService[]).map(s => (
                            <Button key={s} variant="flat" className="h-auto py-4 flex-col gap-2" onPress={() => onPick(s)}>
                                <Icon icon={SERVICES[s].icon} width="26"/>{SERVICES[s].name}
                            </Button>
                        ))}
                    </div>
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}

function EventPicker({events, chosen, onChange}: { events: NotificationEvent[]; chosen: string[]; onChange: (e: string[]) => void }) {
    const groups = [...new Set(events.map(e => e.group))].map(g => ({name: g, events: events.filter(e => e.group === g)}));
    const toggle = (keys: string[], on: boolean) => onChange(on ? [...new Set([...chosen, ...keys])] : chosen.filter(e => !keys.includes(e)));
    return (
        <fieldset>
            <div className="flex items-center justify-between mb-2">
                <legend className="text-sm font-medium">Events</legend>
                <Button size="sm" variant="light" onPress={() => onChange(chosen.length === events.length ? [] : events.map(e => e.key))}>
                    {chosen.length === events.length ? "Clear" : "All"}
                </Button>
            </div>
            <div className="columns-1 sm:columns-2 gap-6">
                {groups.map(g => {
                    const keys = g.events.map(e => e.key);
                    const on = keys.filter(k => chosen.includes(k)).length;
                    if (keys.length === 1) return (
                        <Checkbox key={g.name} size="sm" className="flex max-w-full mb-3" isSelected={on === 1} onValueChange={v => toggle(keys, v)}>
                            {g.events[0].label}
                        </Checkbox>
                    );
                    return (
                        <div key={g.name} className="break-inside-avoid mb-3">
                            <Checkbox size="sm" className="flex max-w-full" isSelected={on === keys.length} isIndeterminate={on > 0 && on < keys.length} onValueChange={v => toggle(keys, v)}>
                                {g.name}
                            </Checkbox>
                            <div className="ml-2.5 pl-4 border-l border-white/10">
                                {g.events.map(e => (
                                    <Checkbox key={e.key} size="sm" className="flex max-w-full" classNames={{label: "text-default-500"}}
                                              isSelected={chosen.includes(e.key)} onValueChange={v => toggle([e.key], v)}>{e.label}</Checkbox>
                                ))}
                            </div>
                        </div>
                    );
                })}
            </div>
        </fieldset>
    );
}

function TargetModal({initial, events, saving, onClose, onSave}: {
    initial: NotificationTarget; events: NotificationEvent[]; saving: boolean; onClose: () => void; onSave: (t: NotificationTarget) => void;
}) {
    const [t, setT] = useState(initial);
    const service = SERVICES[t.service];
    const test = useMutation({
        mutationFn: () => notificationApi.test(t),
        onSuccess: () => toast.success("Sent. Check that it arrived"),
        onError: (e: Error) => toast.error("The test failed", {description: e.message}),
    });
    const saved = (f: TargetField) => (f.key === "url" ? f.secret && t.has_url : f.key === "secret" && t.has_secret && t.url === initial.url);
    const complete = t.name.trim() !== "" && service.fields.every(f => f.optional || t[f.key].trim() !== "" || saved(f));
    return (
        <Modal isOpen onClose={onClose} size="2xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex items-center gap-2"><Icon icon={service.icon} width="22"/>{service.name}</ModalHeader>
                <ModalBody className="gap-4">
                    <Input label="Name" size="sm" value={t.name} onValueChange={name => setT({...t, name})} isRequired/>
                    {service.fields.map(f => (
                        <Input key={f.key} label={f.label} size="sm" type={f.secret ? "password" : "text"} autoComplete={f.secret ? "new-password" : "off"}
                               value={t[f.key]} onValueChange={v => setT({...t, [f.key]: v})} isRequired={!f.optional && !saved(f)}
                               placeholder={saved(f) ? "Saved; type to change" : f.placeholder} description={f.help}/>
                    ))}
                    {t.service === "email" && (
                        <div className="grid grid-cols-2 gap-3">
                            <Select label="Encryption" size="sm" selectedKeys={[t.security]} disallowEmptySelection
                                    onSelectionChange={k => setT({...t, security: String(Array.from(k)[0]) as NotificationTarget["security"]})}>
                                <SelectItem key="tls">TLS (port 465)</SelectItem>
                                <SelectItem key="starttls">STARTTLS (port 587)</SelectItem>
                                <SelectItem key="none">None (port 25)</SelectItem>
                            </Select>
                            <Input label="Port" size="sm" type="number" min={0} max={65535} value={t.port ? String(t.port) : ""} placeholder="The usual one"
                                   onValueChange={v => setT({...t, port: Math.min(65535, Math.max(0, parseInt(v, 10) || 0))})}/>
                        </div>
                    )}
                    {t.service === "email" && t.security === "none" && t.username !== "" && <Problem text="Without encryption, the password can be read on the way to the mail server."/>}
                    <EventPicker events={events} chosen={t.events} onChange={e => setT({...t, events: e})}/>
                </ModalBody>
                <ModalFooter>
                    <Button variant="flat" className="mr-auto" isDisabled={!complete} isLoading={test.isPending} onPress={() => test.mutate()}>Send a test</Button>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isDisabled={!complete} isLoading={saving} onPress={() => onSave(t)}>Save</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/** Where notifications go, and which events each place gets. */
export default function NotificationsPage() {
    const queryClient = useQueryClient();
    const {data, isLoading, error} = useQuery({queryKey: ["notifications"], queryFn: notificationApi.get, refetchInterval: 30_000});
    const [editing, setEditing] = useState<NotificationTarget | null>(null);
    const [picking, setPicking] = useState(false);
    const save = useMutation({
        mutationFn: notificationApi.save,
        onSuccess: next => {
            queryClient.setQueryData(["notifications"], next);
            setEditing(null);
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const [removing, setRemoving] = useState<NotificationTarget | null>(null);
    if (isLoading) return <Loading/>;
    if (!data) return <Problem text={`Couldn't read the notifications: ${(error as Error | null)?.message ?? ""}`}/>;
    const {targets, events} = data;
    const put = (t: NotificationTarget) => save.mutate(targets.some(x => x.id === t.id) ? targets.map(x => (x.id === t.id ? t : x)) : [...targets, t]);
    const summary = (t: NotificationTarget) => {
        if (!t.events.length) return "No events chosen";
        if (t.events.length === events.length) return "Every event";
        const groups = [...new Set(events.filter(e => t.events.includes(e.key)).map(e => e.group))];
        return `${t.events.length} ${t.events.length === 1 ? "event" : "events"}: ${groups.join(", ")}`;
    };
    return (
        <div className="max-w-4xl">
            <SettingsCard id="targets" title="Targets" description="Each one gets the events you choose for it."
                          actions={<Button size="sm" color="primary" startContent={<Icon icon="mdi:plus" width="16"/>} onPress={() => setPicking(true)}>Add</Button>}>
                {!targets.length ? <p className="text-sm text-default-500">Nobody is told anything yet. Add a place for messages to go.</p> : (
                    <div className="flex flex-col divide-y divide-white/[0.06]">
                        {targets.map(t => (
                            <div key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                                <Switch size="sm" aria-label={`Use ${t.name}`} isSelected={t.enabled} isDisabled={save.isPending} onValueChange={enabled => put({...t, enabled})}/>
                                <Icon icon={SERVICES[t.service].icon} width="22" className="text-default-500"/>
                                <div className={`flex-1 min-w-[12rem] ${t.enabled ? "" : "opacity-50"}`}>
                                    <p className="text-sm font-medium">{t.name}</p>
                                    <p className="text-xs text-default-500">{summary(t)}</p>
                                    {t.last && (
                                        <p className={`text-xs ${t.last.error ? "text-danger" : "text-default-500"}`}>
                                            {t.last.error ? `Last message failed ${formatDistanceToNowStrict(new Date(t.last.at * 1000))} ago. ${t.last.error}`
                                                : `Last message ${formatDistanceToNowStrict(new Date(t.last.at * 1000))} ago`}
                                        </p>
                                    )}
                                </div>
                                <div className="flex">
                                    <Tooltip content="Edit">
                                        <Button isIconOnly size="sm" variant="light" aria-label={`Edit ${t.name}`} onPress={() => setEditing(t)}><Icon icon="mdi:pencil-outline" width="18"/></Button>
                                    </Tooltip>
                                    <Tooltip content="Delete">
                                        <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Delete ${t.name}`} onPress={() => setRemoving(t)}><Icon icon="mdi:trash-can-outline" width="18"/></Button>
                                    </Tooltip>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </SettingsCard>
            {picking && <ServicePicker onClose={() => setPicking(false)} onPick={s => {
                setPicking(false);
                setEditing(newTarget(s, USUAL));
            }}/>}
            {editing && <TargetModal key={editing.id} initial={editing} events={events} saving={save.isPending} onClose={() => setEditing(null)} onSave={put}/>}
            <Modal isOpen={!!removing} onClose={() => setRemoving(null)} backdrop="blur" size="sm">
                <ModalContent>
                    <ModalHeader>Delete {removing?.name}?</ModalHeader>
                    <ModalBody><p className="text-sm text-default-500">Its address and token are forgotten too.</p></ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setRemoving(null)}>Cancel</Button>
                        <Button color="danger" onPress={() => {
                            save.mutate(targets.filter(x => x.id !== removing?.id));
                            setRemoving(null);
                        }}>Delete</Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </div>
    );
}
