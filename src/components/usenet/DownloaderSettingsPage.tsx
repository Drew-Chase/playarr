import {Button, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Switch, Textarea} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {useState} from "react";
import {toast} from "sonner";
import {useUsenetSettings} from "../../hooks/useUsenet.ts";
import {type NewsServer, type PostProcessing, PRIORITIES, type UsenetCategory, type UsenetPriority, type UsenetSettings, usenetApi} from "../../lib/usenet.ts";
import SpeedCard, {SERVER_DAYS} from "./SpeedCard.tsx";
import {ArrFolderStatus, FolderStatus} from "./StorageCards.tsx";
import {type Field, Loading, Problem, SaveBar, SettingControl, SettingsCard, SettingsList, SettingsPage, SettingsSubheading, useDraft} from "../settings/SettingsKit.tsx";

const SECTIONS = [
    {id: "general", title: "General"},
    {id: "folders", title: "Folders"},
    {id: "servers", title: "News servers"},
    {id: "speed", title: "Speed and schedule"},
    {id: "categories", title: "Categories"},
    {id: "post", title: "Post-processing"},
    {id: "scripts", title: "Scripts"},
    {id: "api", title: "Sonarr and Radarr"},
];

const newServer = (): NewsServer => ({
    id: crypto.randomUUID(), name: "", host: "", port: 563, tls: true, username: "", password: "", connections: 8,
    priority: 0, retention_days: 0, optional: false, enabled: true, pipelining: 2,
    quota_gb: 0, quota_period: "month", quota_reset_day: 1,
});

function ServerModal({server, onClose, onDone}: { server: NewsServer | null; onClose: () => void; onDone: (s: NewsServer) => void }) {
    const [s, setS] = useState<NewsServer | null>(server);
    const [shownFor, setShownFor] = useState(server);
    if (server !== shownFor) {
        setShownFor(server);
        setS(server);
    }
    const test = useMutation({
        mutationFn: usenetApi.testServer,
        onSuccess: r => (r.success ? toast.success("Connected", {description: r.message}) : toast.error("Couldn't connect", {description: r.message})),
        onError: (e: Error) => toast.error(e.message),
    });
    if (!s) return null;
    const set = <K extends keyof NewsServer>(k: K, v: NewsServer[K]) => setS({...s, [k]: v});
    const num = (v: string) => Math.max(0, parseInt(v || "0", 10) || 0);
    return (
        <Modal isOpen onClose={onClose} size="2xl" backdrop="blur">
            <ModalContent>
                <ModalHeader>{s.name || s.host || "News server"}</ModalHeader>
                <ModalBody className="gap-4">
                    <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                        <Input className="sm:col-span-3" label="Name" size="sm" value={s.name} onValueChange={v => set("name", v)} placeholder="Shown in the downloader"/>
                        <Input className="sm:col-span-3" label="Host" size="sm" value={s.host} onValueChange={v => set("host", v.trim())} placeholder="news.example.com" isRequired/>
                        <Input className="sm:col-span-2" label="Port" size="sm" type="number" value={String(s.port)} onValueChange={v => set("port", num(v))}/>
                        <Switch className="sm:col-span-4" size="sm" isSelected={s.tls}
                                onValueChange={v => setS({...s, tls: v, port: s.port === (v ? 119 : 563) ? (v ? 563 : 119) : s.port})}>
                            Encrypted (TLS)
                        </Switch>
                        <Input className="sm:col-span-3" label="Username" size="sm" value={s.username} onValueChange={v => set("username", v)} autoComplete="off"/>
                        <Input className="sm:col-span-3" label="Password" size="sm" type="password" value={s.password ?? ""} autoComplete="new-password"
                               onValueChange={v => set("password", v)} placeholder={s.has_password ? "Saved; type to change" : ""}/>
                        <Input className="sm:col-span-2" label="Connections" size="sm" type="number" value={String(s.connections)}
                               onValueChange={v => set("connections", num(v))} description="Your plan's limit"/>
                        <Input className="sm:col-span-2" label="Priority" size="sm" type="number" value={String(s.priority)}
                               onValueChange={v => set("priority", num(v))} description="0 is primary; higher fill in"/>
                        <Input className="sm:col-span-2" label="Retention" size="sm" type="number" value={String(s.retention_days)}
                               onValueChange={v => set("retention_days", num(v))} endContent={<span className="text-xs text-default-400">days</span>}
                               description="0 is unlimited"/>
                        <Input className="sm:col-span-2" label="Pipelining" size="sm" type="number" value={String(s.pipelining)}
                               onValueChange={v => set("pipelining", Math.max(1, num(v)))} description="Requests in flight"/>
                    </div>
                    <div>
                        <p className="text-sm font-medium">Quota</p>
                        <p className="text-xs text-default-500 mb-2">The server isn't used once it has sent this much. Leave 0 for an unlimited plan.</p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <Input label="Amount" size="sm" type="number" value={String(s.quota_gb)} onValueChange={v => set("quota_gb", num(v))}
                                   endContent={<span className="text-xs text-default-400">GB</span>}/>
                            {s.quota_gb > 0 && (
                                <Select label="Per" size="sm" selectedKeys={[s.quota_period]}
                                        onSelectionChange={k => {
                                            const period = Array.from(k)[0] as NewsServer["quota_period"] | undefined;
                                            if (period) setS({...s, quota_period: period, quota_reset_day: 1});
                                        }}>
                                    <SelectItem key="day">Day</SelectItem>
                                    <SelectItem key="week">Week</SelectItem>
                                    <SelectItem key="month">Month</SelectItem>
                                    <SelectItem key="total">In total (a block)</SelectItem>
                                </Select>
                            )}
                            {s.quota_gb > 0 && s.quota_period === "week" && (
                                <Select label="Starts over on" size="sm" selectedKeys={[String(s.quota_reset_day)]}
                                        onSelectionChange={k => set("quota_reset_day", Number(Array.from(k)[0] ?? 1))}>
                                    {SERVER_DAYS.map((d, i) => <SelectItem key={String(i + 1)}>{d}</SelectItem>)}
                                </Select>
                            )}
                            {s.quota_gb > 0 && s.quota_period === "month" && (
                                <Input label="Starts over on day" size="sm" type="number" min={1} max={31} value={String(s.quota_reset_day)}
                                       onValueChange={v => set("quota_reset_day", Math.min(31, num(v)))}/>
                            )}
                        </div>
                    </div>
                    <div className="flex flex-col gap-2">
                        <Switch size="sm" isSelected={s.enabled} onValueChange={v => set("enabled", v)}>Use this server</Switch>
                        <Switch size="sm" isSelected={s.optional} onValueChange={v => set("optional", v)}>
                            Optional: a download doesn't wait when this server is down
                        </Switch>
                    </div>
                </ModalBody>
                <ModalFooter>
                    <Button variant="flat" className="mr-auto" isLoading={test.isPending} isDisabled={!s.host}
                            startContent={!test.isPending && <Icon icon="mdi:lan-connect" width="18"/>} onPress={() => test.mutate(s)}>
                        Test
                    </Button>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isDisabled={!s.host} onPress={() => onDone(s)}>Done</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function ApiKeyCard() {
    const [key, setKey] = useState<string | null>(null);
    const reveal = useMutation({mutationFn: usenetApi.apiKey, onSuccess: r => setKey(r.api_key), onError: (e: Error) => toast.error(e.message)});
    const regen = useMutation({
        mutationFn: usenetApi.regenerateApiKey,
        onSuccess: r => {
            setKey(r.api_key);
            toast.success("New API key made", {description: "Update it in Sonarr and Radarr."});
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const origin = window.location.origin;
    return (
        <SettingsCard id="api" title="Sonarr and Radarr"
                      description="Playarr's downloader speaks SABnzbd's API. In Sonarr or Radarr add a SABnzbd download client with these details.">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                <div><p className="text-xs text-default-500">Host and port</p><p className="font-mono">{window.location.hostname}:{window.location.port || (window.location.protocol === "https:" ? 443 : 80)}</p></div>
                <div><p className="text-xs text-default-500">URL base</p><p className="font-mono">/sabnzbd</p></div>
                <div><p className="text-xs text-default-500">Full URL</p><p className="font-mono truncate">{origin}/sabnzbd/api</p></div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <Input size="sm" className="max-w-md font-mono" aria-label="API key" readOnly value={key ?? "••••••••••••••••••••••••••••••••"}
                       endContent={key && (
                           <Button isIconOnly size="sm" variant="light" aria-label="Copy the API key"
                                   onPress={() => navigator.clipboard.writeText(key).then(() => toast.success("Copied"))}>
                               <Icon icon="mdi:content-copy" width="16"/>
                           </Button>
                       )}/>
                {!key && <Button size="sm" variant="flat" isLoading={reveal.isPending} onPress={() => reveal.mutate()}>Show</Button>}
                <Button size="sm" variant="light" color="danger" isLoading={regen.isPending} onPress={() => regen.mutate()}>Make a new key</Button>
            </div>
            <ArrFolderStatus/>
        </SettingsCard>
    );
}

const POST_FIELDS: Field[] = [
    {key: "check_availability", label: "Check availability first", kind: "bool",
        help: "Ask the servers for a sample of articles before downloading, and fail a release early when too many are gone."},
    {key: "abort_unrecoverable", label: "Stop downloads that can't be completed", kind: "bool",
        help: "Fail a download as soon as more data is missing than its par2 files can repair."},
    {key: "unpack", label: "Unpack archives", kind: "bool", help: "Extract RAR, 7z and ZIP archives after downloading."},
    {key: "direct_unpack", label: "Unpack while downloading", kind: "bool", help: "Extract each archive set as soon as all of its parts are in."},
    {key: "delete_archives", label: "Delete archives after unpacking", kind: "bool"},
    {key: "keep_failed_files", label: "Keep the files of failed downloads", kind: "bool"},
];

const CLEANUP_FIELDS: Field[] = [
    {key: "deobfuscate", label: "Fix random names", kind: "bool",
        help: "Name the main file after the download when its own name is a random string. Names from par2 files are always restored."},
    {key: "remove_samples", label: "Delete samples", kind: "bool", help: "Only when the full video is there too."},
    {key: "abort_encrypted", label: "Stop encrypted downloads early", kind: "bool",
        help: "Fail a download as soon as its archive turns out to need a password nobody knows."},
    {key: "unwanted_action", label: "Downloads with unwanted files", kind: "select",
        help: "Failing them makes Sonarr and Radarr look for another release.",
        options: [{value: "fail", label: "Fail the download"}, {value: "delete", label: "Delete those files"}, {value: "off", label: "Allow them"}]},
];

const SCRIPT_FIELDS: Field[] = [
    {key: "script_on_failure", label: "Run for failed downloads too", kind: "bool"},
    {key: "script_can_fail", label: "A failing script fails the download", kind: "bool", help: "When it exits with anything but 0."},
    {key: "script_timeout_minutes", label: "Stop after", kind: "number", unit: "minutes"},
];

const PROGRAM_FIELDS: Field[] = [
    {key: "par2_path", label: "par2", kind: "text", help: "par2cmdline or par2cmdline-turbo, for repairs. Empty: look on the PATH.", wide: true},
    {key: "sevenzip_path", label: "7-Zip", kind: "text", help: "7z, for 7z, ZIP and (without unrar) RAR. Empty: look on the PATH.", wide: true},
    {key: "unrar_path", label: "unrar", kind: "text", help: "Preferred for RAR when present. Empty: look on the PATH.", wide: true},
];

/** The downloader's settings, saved together. */
export default function DownloaderSettingsPage() {
    const queryClient = useQueryClient();
    const {data, isLoading, isError, error} = useUsenetSettings();
    const {draft, set, dirty, reset} = useDraft(data as (UsenetSettings & Record<string, unknown>) | undefined);
    const [editing, setEditing] = useState<NewsServer | null>(null);
    const save = useMutation({
        mutationFn: (s: UsenetSettings) => {
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            const {has_api_key, server_time, ...rest} = s;
            return usenetApi.saveSettings({
                ...rest,
                servers: rest.servers.map(x => ({...x, password: x.password ?? ""})),
                categories: rest.categories.filter(c => c.name),
                post: {...rest.post, passwords: rest.post.passwords.map(p => p.trim()).filter(Boolean),
                    unwanted_extensions: rest.post.unwanted_extensions.map(e => e.replace(/^\.+/, "").toLowerCase()).filter(Boolean)},
            });
        },
        onSuccess: next => {
            queryClient.setQueryData(["usenet", "settings"], next);
            void queryClient.invalidateQueries({queryKey: ["usenet"]});
            toast.success("Downloader settings saved");
        },
        onError: (e: Error) => toast.error(e.message),
    });

    if (isLoading) return <Loading/>;
    if (isError || !draft) return <Problem text={`Couldn't read the downloader settings: ${(error as Error | null)?.message ?? "no answer"}`}/>;
    const bar = <SaveBar dirty={dirty} saving={save.isPending} onSave={() => save.mutate(draft)} onReset={reset}/>;
    const servers = draft.servers;
    const putServer = (s: NewsServer) => {
        set("servers", servers.some(x => x.id === s.id) ? servers.map(x => (x.id === s.id ? s : x)) : [...servers, s]);
        setEditing(null);
    };
    const setPost = (p: Partial<PostProcessing>) => set("post", {...draft.post, ...p});
    const postField = (f: Field) => (
        <SettingControl key={f.key} field={f} value={draft.post[f.key as keyof PostProcessing]}
                        onChange={v => setPost({[f.key]: f.kind === "number" ? Math.max(1, Math.round(Number(v) || 1)) : v})}/>
    );
    const cats = draft.categories;
    const setCat = (i: number, c: Partial<UsenetCategory>) => set("categories", cats.map((x, j) => (j === i ? {...x, ...c} : x)));

    return (
        <SettingsPage sections={SECTIONS}>
            <SettingsCard id="general" title="General" description="Playarr's own Usenet downloader" actions={bar}>
                <SettingsList>
                    <SettingControl field={{key: "enabled", label: "Turn on the downloader", kind: "bool",
                        help: "Downloads only start once at least one news server is set up."}} value={draft.enabled} onChange={v => set("enabled", v)}/>
                    <SettingControl field={{key: "article_cache_mb", label: "Memory for articles", kind: "number", unit: "MB",
                        help: "Downloaded articles waiting to be written to disk."}}
                                    value={draft.article_cache_mb} onChange={v => set("article_cache_mb", v ?? 128)}/>
                </SettingsList>
            </SettingsCard>

            <SettingsCard id="folders" title="Folders" description="Where downloads go, and how much space to leave" actions={bar}>
                <SettingsList>
                    <SettingControl field={{key: "incomplete_dir", label: "Downloading folder", kind: "text",
                        help: "Where downloads are put together. Empty: a folder next to the config."}}
                                    value={draft.incomplete_dir} onChange={v => set("incomplete_dir", v)}/>
                    <SettingControl field={{key: "complete_dir", label: "Finished folder", kind: "text",
                        help: "Where finished downloads go, in a folder per category. Sonarr and Radarr must see this path."}}
                                    value={draft.complete_dir} onChange={v => set("complete_dir", v)}/>
                    <SettingControl field={{key: "watch_dir", label: "Watched folder", kind: "text",
                        help: "NZBs dropped here are added; a subfolder's name is the category. Empty: off."}}
                                    value={draft.watch_dir} onChange={v => set("watch_dir", v)}/>
                    <SettingControl field={{key: "min_free_gb", label: "Keep free", kind: "number", unit: "GB",
                        help: "Downloading waits while a download folder has less than this left, and a job that won't fit doesn't start."}}
                                    value={draft.min_free_gb} onChange={v => set("min_free_gb", Math.max(0, Math.round(Number(v ?? 1))))}/>
                    <SettingControl field={{key: "permissions", label: "Permissions", kind: "text",
                        help: "Given to finished folders, such as 775; files get the same without execute. Empty: leave them as they are. Not used on Windows."}}
                                    value={draft.permissions} onChange={v => set("permissions", v)}/>
                </SettingsList>
                <FolderStatus minFreeGb={data?.min_free_gb ?? 1}/>
            </SettingsCard>

            <SettingsCard id="servers" title="News servers" actions={<>
                {bar}
                <Button size="sm" variant="flat" startContent={<Icon icon="mdi:plus" width="16"/>} onPress={() => setEditing(newServer())}>Add server</Button>
            </>} description="Priority 0 servers download first; higher numbers fill in articles the others are missing.">
                {servers.length === 0 && <p className="text-sm text-default-500">No servers yet. Add the one from your Usenet provider.</p>}
                <div className="flex flex-col divide-y divide-white/[0.06]">
                    {[...servers].sort((a, b) => a.priority - b.priority).map(s => (
                        <div key={s.id} className={`flex items-center gap-3 py-3 ${s.enabled ? "" : "opacity-60"}`}>
                            <Icon icon={s.tls ? "mdi:lock-outline" : "mdi:lock-open-variant-outline"} width="18" className="text-default-400 shrink-0"/>
                            <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium truncate">{s.name || s.host}</p>
                                <p className="text-xs text-default-500 truncate">{s.host}:{s.port} · {s.connections} connections
                                    {s.retention_days ? ` · ${s.retention_days} days` : ""}
                                    {s.quota_gb ? ` · ${s.quota_gb} GB ${s.quota_period === "total" ? "in total" : `a ${s.quota_period}`}` : ""}</p>
                            </div>
                            <Chip size="sm" variant="flat" color={s.priority === 0 ? "primary" : "default"}>{s.priority === 0 ? "Primary" : `Fill ${s.priority}`}</Chip>
                            {s.optional && <Chip size="sm" variant="flat">Optional</Chip>}
                            {!s.enabled && <Chip size="sm" variant="flat">Off</Chip>}
                            <Button isIconOnly size="sm" variant="light" aria-label={`Edit ${s.name || s.host}`} onPress={() => setEditing(s)}>
                                <Icon icon="mdi:pencil-outline" width="18"/>
                            </Button>
                            <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Remove ${s.name || s.host}`}
                                    onPress={() => set("servers", servers.filter(x => x.id !== s.id))}>
                                <Icon icon="mdi:trash-can-outline" width="18"/>
                            </Button>
                        </div>
                    ))}
                </div>
            </SettingsCard>

            <SpeedCard draft={draft} set={set} actions={bar}/>

            <SettingsCard id="categories" title="Categories" actions={<>
                {bar}
                <Button size="sm" variant="flat" startContent={<Icon icon="mdi:plus" width="16"/>}
                        onPress={() => set("categories", [...cats, {name: "", priority: "normal", folder: "", script: ""}])}>Add category</Button>
            </>} description="Sonarr and Radarr tag their downloads with a category (tv and movies by default). Each gets its own folder.">
                <div className="flex flex-col gap-2">
                    {cats.map((c, i) => (
                        <div key={i} className="grid grid-cols-1 md:grid-cols-[10rem_9rem_minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 items-center">
                            <Input size="sm" aria-label="Name" placeholder="Name" value={c.name} onValueChange={v => setCat(i, {name: v.trim()})}/>
                            <Select size="sm" aria-label="Priority" selectedKeys={[c.priority]}
                                    onSelectionChange={k => setCat(i, {priority: (Array.from(k)[0] as UsenetPriority) ?? "normal"})}>
                                {PRIORITIES.map(p => <SelectItem key={p.key}>{p.label}</SelectItem>)}
                            </Select>
                            <Input size="sm" aria-label="Folder" placeholder={`Folder (${c.name || "name"})`} value={c.folder} onValueChange={v => setCat(i, {folder: v})}/>
                            <Input size="sm" aria-label="Script" placeholder="Script after finishing (optional)" value={c.script} onValueChange={v => setCat(i, {script: v})}/>
                            <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Remove ${c.name || "category"}`}
                                    onPress={() => set("categories", cats.filter((_, j) => j !== i))}>
                                <Icon icon="mdi:trash-can-outline" width="18"/>
                            </Button>
                        </div>
                    ))}
                    {cats.length === 0 && <p className="text-sm text-default-500">No categories: everything goes straight into the finished folder.</p>}
                </div>
            </SettingsCard>

            <SettingsCard id="post" title="Post-processing" actions={bar} description="What happens after the articles are in">
                <SettingsList>
                    {POST_FIELDS.map(postField)}
                </SettingsList>
                <SettingsSubheading>Clean up</SettingsSubheading>
                <SettingsList>
                    {CLEANUP_FIELDS.map(postField)}
                    {draft.post.unwanted_action !== "off" && (
                        <SettingControl field={{key: "unwanted_extensions", label: "Unwanted files", kind: "longtext",
                            help: "File extensions, separated by spaces. Programs and shortcuts in a video download are usually malware."}}
                                        value={draft.post.unwanted_extensions.join(" ")}
                                        onChange={v => setPost({unwanted_extensions: String(v).split(/[\s,]/)})}/>
                    )}
                </SettingsList>
                <SettingsSubheading>Programs</SettingsSubheading>
                <SettingsList>{PROGRAM_FIELDS.map(postField)}</SettingsList>
                <SettingsSubheading>Archive passwords</SettingsSubheading>
                <Textarea size="sm" minRows={2} aria-label="Archive passwords" placeholder="One per line, tried in order"
                          value={draft.post.passwords.join("\n")}
                          onValueChange={v => setPost({passwords: v.split("\n")})}/>
            </SettingsCard>

            <SettingsCard id="scripts" title="Scripts" actions={bar}
                          description="Run a program after each download. It gets the arguments and SAB_ variables SABnzbd gives its scripts.">
                <SettingsList>
                    <SettingControl field={{key: "script", label: "Script", kind: "text",
                        help: "Full path. A category's own script replaces it; enter None there to run nothing."}}
                                    value={draft.post.script} onChange={v => setPost({script: String(v)})}/>
                    {SCRIPT_FIELDS.map(postField)}
                </SettingsList>
            </SettingsCard>

            <ApiKeyCard/>
            <ServerModal server={editing} onClose={() => setEditing(null)} onDone={putServer}/>
        </SettingsPage>
    );
}
