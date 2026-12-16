import {Button, Chip, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Switch, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {format, formatDistanceToNowStrict} from "date-fns";
import {useRef, useState} from "react";
import {toast} from "sonner";
import {useBackupActions, useBackups} from "../../hooks/useBackups.ts";
import {api} from "../../lib/api.ts";
import {type Backup, type BackupKind, type BackupSettings, backupsApi} from "../../lib/backups.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {Loading, Problem, SettingsCard, SettingsList} from "./SettingsKit.tsx";
import {Restarting} from "./UpdatesPage.tsx";

const KINDS: Record<BackupKind, { label: string; icon: string }> = {
    manual: {label: "By hand", icon: "mdi:gesture-tap"},
    scheduled: {label: "Scheduled", icon: "mdi:calendar-clock"},
    uploaded: {label: "Uploaded", icon: "mdi:upload"},
    "pre-restore": {label: "Before a restore", icon: "mdi:history"},
};

const EVERY = [1, 2, 3, 7, 14, 30];
const KEEP = [1, 3, 5, 7, 10, 14, 30];

function Row({label, help, children}: { label: string; help: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
                <p className="text-sm font-medium">{label}</p>
                <p className="text-xs text-default-500">{help}</p>
            </div>
            {children}
        </div>
    );
}

function Schedule({settings, last}: { settings: BackupSettings; last?: Backup }) {
    const {saveSettings} = useBackupActions();
    const save = (change: Partial<BackupSettings>) => saveSettings.mutate({...settings, ...change});
    const pick = (values: number[], value: number, unit: (n: number) => string, onPick: (n: number) => void, label: string) => (
        <Select aria-label={label} size="sm" className="w-40" isDisabled={!settings.scheduled || saveSettings.isPending}
                selectedKeys={[String(value)]} disallowEmptySelection
                onSelectionChange={keys => onPick(Number(Array.from(keys)[0]))}>
            {[...new Set([...values, value])].sort((a, b) => a - b).map(n => <SelectItem key={String(n)}>{unit(n)}</SelectItem>)}
        </Select>
    );
    return (
        <SettingsCard id="schedule" title="Schedule"
                      description={settings.scheduled
                          ? last ? `Last scheduled backup ${formatDistanceToNowStrict(last.created_at * 1000)} ago` : "The first scheduled backup is made a few minutes after Playarr starts"
                          : "Only backups made by hand"}>
            <SettingsList>
                <Row label="Back up on a schedule" help="Settings, users, roles, requests, watch history and the rest of Playarr's database">
                    <Switch size="sm" aria-label="Back up on a schedule" isSelected={settings.scheduled}
                            isDisabled={saveSettings.isPending} onValueChange={scheduled => save({scheduled})}/>
                </Row>
                <Row label="How often" help="Days between scheduled backups">
                    {pick(EVERY, settings.every_days, n => n === 1 ? "Every day" : n === 7 ? "Every week" : `Every ${n} days`, every_days => save({every_days}), "How often")}
                </Row>
                <Row label="Keep" help="Older scheduled backups are deleted. Backups made by hand stay until you delete them">
                    {pick(KEEP, settings.keep, n => n === 1 ? "The newest one" : `The newest ${n}`, keep => save({keep}), "How many to keep")}
                </Row>
            </SettingsList>
        </SettingsCard>
    );
}

function Confirm({title, action, danger, children, onConfirm, onClose}: {
    title: string; action: string; danger?: boolean; children: React.ReactNode; onConfirm: () => void; onClose: () => void;
}) {
    return (
        <Modal isOpen onClose={onClose} backdrop="blur">
            <ModalContent>
                <ModalHeader>{title}</ModalHeader>
                <ModalBody className="text-sm text-default-600 gap-3">{children}</ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color={danger ? "danger" : "primary"} onPress={() => {
                        onClose();
                        onConfirm();
                    }}>{action}</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function BackupRow({backup, canRestore, onRestore, onDelete, deleting}: {
    backup: Backup; canRestore: boolean; onRestore: () => void; onDelete: () => void; deleting: boolean;
}) {
    const kind = KINDS[backup.kind];
    const at = new Date(backup.created_at * 1000);
    return (
        <div className="flex flex-wrap items-center gap-3 py-3">
            <div className="w-10 h-10 rounded-lg bg-default-100 flex items-center justify-center shrink-0">
                <Icon icon="mdi:archive-outline" width="20" className="text-default-500"/>
            </div>
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium" title={backup.name}>{format(at, "PPP 'at' p")}</p>
                <p className="text-xs text-default-500">{formatDistanceToNowStrict(at, {addSuffix: true})} · {formatFileSize(backup.size)}</p>
            </div>
            <Chip size="sm" variant="flat" startContent={<Icon icon={kind.icon} width="14" className="ml-1"/>}>{kind.label}</Chip>
            <div className="flex items-center gap-1">
                {canRestore && (
                    <>
                        <Tooltip content="Download">
                            <Button isIconOnly size="sm" variant="light" aria-label={`Download ${backup.name}`} as="a"
                                    href={backupsApi.downloadUrl(backup.name)} download={backup.name}>
                                <Icon icon="mdi:download" width="18"/>
                            </Button>
                        </Tooltip>
                        <Button size="sm" variant="flat" onPress={onRestore} startContent={<Icon icon="mdi:backup-restore" width="16"/>}>Restore</Button>
                    </>
                )}
                <Tooltip content="Delete">
                    <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Delete ${backup.name}`} isLoading={deleting} onPress={onDelete}>
                        <Icon icon="mdi:trash-can-outline" width="18"/>
                    </Button>
                </Tooltip>
            </div>
        </div>
    );
}

/** Backups of Playarr's settings and database: on a schedule, by hand, uploaded, and restoring one. */
export default function BackupsPage() {
    const {data, isLoading, error} = useBackups();
    const {create, upload, remove} = useBackupActions();
    const [restoring, setRestoring] = useState<Backup | null>(null);
    const [deleting, setDeleting] = useState<Backup | null>(null);
    const [since, setSince] = useState<number | null>(null);
    const file = useRef<HTMLInputElement>(null);

    if (isLoading) return <Loading/>;
    if (!data) return <Problem text={(error as Error)?.message ?? "Couldn't read the backups."}/>;

    const restore = async (b: Backup) => {
        try {
            const started = (await api.get<{ start_time: number }>("/status")).start_time;
            await backupsApi.restore(b.name);
            setSince(started);
        } catch (e) {
            toast.error((e as Error).message);
        }
    };

    return (
        <div className="flex flex-col gap-6 max-w-4xl">
            <Schedule settings={data.settings} last={data.backups.find(b => b.kind === "scheduled")}/>
            <SettingsCard id="backups" title="Backups"
                          description={<>Kept in <code className="text-xs">{data.folder}</code></>}
                          actions={<>
                              {data.can_restore && (
                                  <>
                                      <input ref={file} type="file" accept=".zip,application/zip" className="hidden"
                                             onChange={e => {
                                                 const f = e.target.files?.[0];
                                                 if (f) upload.mutate(f);
                                                 e.target.value = "";
                                             }}/>
                                      <Button size="sm" variant="flat" isLoading={upload.isPending} onPress={() => file.current?.click()}
                                              startContent={!upload.isPending && <Icon icon="mdi:upload" width="16"/>}>Upload</Button>
                                  </>
                              )}
                              <Button size="sm" color="primary" isLoading={create.isPending} onPress={() => create.mutate()}
                                      startContent={!create.isPending && <Icon icon="mdi:content-save-outline" width="16"/>}>Back up now</Button>
                          </>}>
                {data.backups.length === 0 ? (
                    <div className="flex flex-col items-center text-center gap-2 py-8 text-default-500">
                        <Icon icon="mdi:archive-off-outline" width="36"/>
                        <p className="text-sm">No backups yet</p>
                    </div>
                ) : (
                    <SettingsList>
                        {data.backups.map(b => (
                            <BackupRow key={b.name} backup={b} canRestore={data.can_restore}
                                       deleting={remove.isPending && remove.variables === b.name}
                                       onRestore={() => setRestoring(b)} onDelete={() => setDeleting(b)}/>
                        ))}
                    </SettingsList>
                )}
                {!data.can_restore && (
                    <p className="text-xs text-default-500">
                        Only the Plex server owner can download, upload and restore backups: they hold every key and password in Playarr's settings.
                    </p>
                )}
            </SettingsCard>

            {restoring && (
                <Confirm title="Restore this backup?" action="Restore and restart" onClose={() => setRestoring(null)}
                         onConfirm={() => restore(restoring)}>
                    <p>Playarr goes back to its settings and database from <strong>{format(new Date(restoring.created_at * 1000), "PPP 'at' p")}</strong>, and restarts.</p>
                    <p>Anything changed since then is replaced: requests, users and roles, watch history, downloads in the queue. A backup of how things are now is made first, so you can go back.</p>
                    <p>Whatever plays through Playarr and watch parties stop. You may need to sign in again.</p>
                </Confirm>
            )}
            {deleting && (
                <Confirm title="Delete this backup?" action="Delete" danger onClose={() => setDeleting(null)}
                         onConfirm={() => remove.mutate(deleting.name)}>
                    <p>The backup from {format(new Date(deleting.created_at * 1000), "PPP 'at' p")} is deleted from Playarr's machine. This can't be undone.</p>
                </Confirm>
            )}
            {since !== null && <Restarting since={since}/>}
        </div>
    );
}
