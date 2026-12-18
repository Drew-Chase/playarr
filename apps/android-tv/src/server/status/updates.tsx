// Updates and backups on the TV, the phone's (apps/mobile/src/server/status.tsx).
// Updates: Playarr's and Plex's versions, whether a newer one is out and
// what it changes; installing it (which restarts it and interrupts everyone
// watching) asks first, Cancel focused. Backups: the schedule, Back up now,
// and restoring or deleting one, both asked first. Both need settings.manage.
// Rows aren't disabled while a change is sent: a disabled view can't hold
// focus, so the row just pressed would drop it; a second press is ignored.
import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {type Backup, backupsApi, type BackupSettings, isUpdating, updatesApi} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {ago, BACKUP_KIND, errorText, formatBytes, updateProgressText} from "@playarr/app-native";
import {DetailsPanel, Failed, Group, InfoRow, ListRow, Loading, Note, NumberRow, Row, SectionPage, ToggleRow, useConfirm} from "../kit";
import {afterPanel, LongPanel, PanelLine, useShown} from "./ui";

/** Markdown release notes as plain lines. */
const noteLines = (notes: string) => notes.split("\n").map(l => l.replace(/[#*`]/g, "").replace(/^\s*[-+]\s+/, "• ").trim()).filter(Boolean);

export function Updates() {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const [notes, setNotes] = useState<{ title: string; lines: string[] } | null>(null);
    const playarr = useQuery({queryKey: ["updates"], queryFn: updatesApi.get, refetchInterval: q => (isUpdating(q.state.data?.progress) ? 1500 : false)});
    const plex = useQuery({
        queryKey: ["updates", "plex"], queryFn: updatesApi.plex, retry: false,
        refetchInterval: q => (isUpdating(q.state.data?.progress) ? 2000 : false),
    });
    const act = useMutation({
        mutationFn: (job: () => Promise<unknown>) => job(),
        // Pending until the new state is read, so a second press waits for it
        onSuccess: () => qc.invalidateQueries({queryKey: ["updates"]}),
        onError: e => toast.error(errorText(e)),
    });
    const p = playarr.data;
    const newest = p?.releases[0];
    const x = plex.data;
    const pProgress = p ? updateProgressText(p.progress) : null;
    const xProgress = x ? updateProgressText(x.progress) : null;
    return (
        <SectionPage>
            <Group title="Playarr">
                {playarr.isLoading ? <Loading/> : playarr.error ? <Failed error={playarr.error} onRetry={() => void playarr.refetch()}/> : p ? (
                    <>
                        <InfoRow label={newest ? `Version ${newest.version} is out` : "Up to date"} icon={newest ? "mdi:arrow-up-circle-outline" : "mdi:check-circle-outline"}
                                 value={`This is ${p.current}`}
                                 detail={[p.checked_at ? `Checked ${ago(p.checked_at).toLowerCase()}` : null, p.error].filter(Boolean).join(" · ") || undefined}/>
                        {pProgress ? <Note tone={p.progress.step === "failed" ? "danger" : "default"}>{pProgress}</Note> : null}
                        {newest && !p.blocked ? (
                            <Row label={`Install Playarr ${newest.version}`} icon="mdi:download"
                                 detail={isUpdating(p.progress) ? "Installing…" : "Playarr restarts when it's done"}
                                 onPress={() => !isUpdating(p.progress) && confirm.ask({
                                     title: `Install Playarr ${newest.version}?`, message: "Playarr restarts when it's done; everyone watching is interrupted.",
                                     confirmLabel: "Install", danger: false, onConfirm: () => act.mutate(updatesApi.install),
                                 })}/>
                        ) : null}
                        {newest && p.blocked ? <Note tone="warning">{p.blocked.message}</Note> : null}
                        {newest?.notes ? (
                            <Row label="What's new" icon="mdi:text-box-outline" detail={noteLines(newest.notes).slice(0, 2).join(" ")}
                                 onPress={() => setNotes({title: `Playarr ${newest.version}`, lines: p.releases.flatMap(r => [`Version ${r.version}`, ...noteLines(r.notes)])})}/>
                        ) : null}
                        <ToggleRow label="Look for updates by itself" value={p.check}
                                   onChange={v => !act.isPending && act.mutate(() => updatesApi.setCheck(v))}/>
                        <Row label="Check now" icon="mdi:refresh" chevron={false} onPress={() => !act.isPending && act.mutate(updatesApi.check)}/>
                    </>
                ) : null}
            </Group>
            <Group title="Plex Media Server">
                {plex.isLoading ? <Loading/> : plex.error ? (
                    <ListRow title="Can't ask Plex" subtitle={errorText(plex.error)} icon="mdi:alert-circle-outline"/>
                ) : x ? (
                    <>
                        <InfoRow label={x.release ? `Version ${x.release.version} is out` : "Up to date"} value={`This is ${x.version}`}
                                 icon={x.release ? "mdi:arrow-up-circle-outline" : "mdi:check-circle-outline"}
                                 detail={[x.checked_at ? `Checked ${ago(x.checked_at).toLowerCase()}` : null, x.release && !x.can_install ? "Install it on Plex's machine" : null]
                                     .filter(Boolean).join(" · ") || undefined}/>
                        {xProgress ? <Note tone={x.progress.step === "failed" ? "danger" : "default"}>{xProgress}</Note> : null}
                        {x.release && x.can_install ? (
                            <Row label={`Install Plex ${x.release.version}`} icon="mdi:download"
                                 detail={isUpdating(x.progress) ? "Installing…" : "Plex restarts when it's done"}
                                 onPress={() => !isUpdating(x.progress) && confirm.ask({
                                     title: `Install Plex ${x.release!.version}?`, message: "Plex restarts; everyone watching is interrupted.",
                                     confirmLabel: "Install", danger: false, onConfirm: () => act.mutate(updatesApi.installPlex),
                                 })}/>
                        ) : null}
                        {x.release && (x.release.added.length || x.release.fixed.length) ? (
                            <Row label="What's new" icon="mdi:text-box-outline" detail={`${x.release.added.length} added, ${x.release.fixed.length} fixed`}
                                 onPress={() => setNotes({
                                     title: `Plex ${x.release!.version}`,
                                     lines: [...x.release!.added.length ? ["Added", ...x.release!.added.map(a => `• ${a}`)] : [],
                                         ...x.release!.fixed.length ? ["Fixed", ...x.release!.fixed.map(f => `• ${f}`)] : []],
                                 })}/>
                        ) : null}
                        <Row label="Check now" icon="mdi:refresh" chevron={false} onPress={() => !act.isPending && act.mutate(updatesApi.checkPlex)}/>
                    </>
                ) : null}
            </Group>
            <LongPanel isOpen={!!notes} onClose={() => setNotes(null)} title={notes?.title ?? ""}>
                {notes?.lines.map((l, i) => <PanelLine key={i} title={l}/>)}
            </LongPanel>
            {confirm.dialog}
        </SectionPage>
    );
}

export function Backups() {
    const qc = useQueryClient();
    const confirm = useConfirm();
    const panel = useShown<Backup>();
    const {data, isLoading, error, refetch} = useQuery({queryKey: ["backups"], queryFn: backupsApi.overview});
    const act = useMutation({
        mutationFn: (c: { run: () => Promise<unknown>; done?: string }) => c.run(),
        onSuccess: (_, c) => {
            if (c.done) toast.success(c.done);
            // Pending until the new state is read: the next change builds on it
            return qc.invalidateQueries({queryKey: ["backups"]});
        },
        onError: e => toast.error(errorText(e)),
    });
    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!data) return <SectionPage><Failed title="Couldn't read the backups" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const s = data.settings;
    const save = (next: BackupSettings) => !act.isPending && act.mutate({run: () => backupsApi.saveSettings(next), done: "Backup schedule saved"});
    const b = panel.shown;
    const when = (x: Backup) => new Date(x.created_at * 1000).toLocaleString();
    return (
        <SectionPage>
            <Group title="Schedule">
                <ToggleRow label="Back up on a schedule" value={s.scheduled}
                           detail={s.scheduled ? `Every ${s.every_days} day${s.every_days === 1 ? "" : "s"}, keeping ${s.keep}` : "Off"}
                           onChange={v => save({...s, scheduled: v})}/>
                <NumberRow label="Every" unit="days" value={s.every_days} min={1} max={365} disabled={!s.scheduled}
                           onChange={n => n != null && save({...s, every_days: n})}/>
                <NumberRow label="Keep" unit="backups" value={s.keep} min={1} max={100} disabled={!s.scheduled}
                           onChange={n => n != null && save({...s, keep: n})}/>
                <InfoRow label="Kept in" value={data.folder}/>
            </Group>
            <Group title={`Backups · ${data.backups.length}`}>
                <Row label="Back up now" icon="mdi:plus" chevron={false} onPress={() => !act.isPending && act.mutate({run: backupsApi.create, done: "Backed up"})}/>
                {data.backups.length ? data.backups.map(x => (
                    <ListRow key={x.name} title={when(x)} meta={[BACKUP_KIND[x.kind], formatBytes(x.size)]} icon="mdi:archive-outline" onPress={() => panel.open(x)}/>
                )) : <ListRow title="No backups yet" icon="mdi:archive-off-outline"/>}
            </Group>
            <DetailsPanel isOpen={!!b} onClose={panel.close} title={b ? when(b) : ""}
                          facts={b ? [{label: "Made", value: BACKUP_KIND[b.kind]}, {label: "Size", value: formatBytes(b.size)}, {label: "File", value: b.name}] : []}
                          actions={b ? [
                              ...data.can_restore ? [{
                                  label: "Restore", icon: "mdi:backup-restore", danger: true, detail: "Playarr restarts with it",
                                  onPress: () => {
                                      panel.close();
                                      afterPanel(() => confirm.ask({
                                          title: "Restore this backup?", message: "Playarr backs up what it has now, puts this one back and restarts.", confirmLabel: "Restore",
                                          onConfirm: () => act.mutate({run: () => backupsApi.restore(b.name), done: "Restoring; Playarr restarts"}),
                                      }));
                                  },
                              }] : [],
                              {
                                  label: "Delete", icon: "mdi:trash-can-outline", danger: true, onPress: () => {
                                      panel.close();
                                      afterPanel(() => confirm.ask({
                                          title: "Delete this backup?", message: "It can't be brought back.", confirmLabel: "Delete",
                                          onConfirm: () => act.mutate({run: () => backupsApi.remove(b.name)}),
                                      }));
                                  },
                              },
                          ] : []}/>
            {confirm.dialog}
        </SectionPage>
    );
}
