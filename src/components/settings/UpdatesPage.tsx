import {Button, Chip, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Progress, Snippet, Spinner, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {format, formatDistanceToNowStrict} from "date-fns";
import {type ReactNode, useEffect, useRef, useState} from "react";
import {toast} from "sonner";
import {useNowPlaying} from "../../hooks/useArr.ts";
import {usePlayarrUpdate, usePlexUpdate} from "../../hooks/useUpdates.ts";
import {api} from "../../lib/api.ts";
import {isUpdating, type PlayarrUpdate, type PlexUpdate, type UpdateProgress, updatesApi} from "../../lib/updates.ts";
import {formatFileSize} from "../../lib/utils.ts";
import Markdown from "../Markdown.tsx";
import {Loading, Problem, SettingsCard} from "./SettingsKit.tsx";

const short = (version: string) => version.split("-")[0];

function Versions({current, next}: { current: string; next?: string }) {
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-2xl font-bold tabular-nums">{short(current)}</span>
            {next ? (
                <>
                    <Icon icon="mdi:arrow-right" width="22" className="text-default-400"/>
                    <span className="text-2xl font-bold tabular-nums text-primary">{short(next)}</span>
                </>
            ) : <Chip size="sm" variant="flat" color="success" startContent={<Icon icon="mdi:check" width="14"/>}>Up to date</Chip>}
        </div>
    );
}

function Steps({progress, name}: { progress: UpdateProgress; name: string }) {
    if (progress.step === "failed") return <Problem text={progress.error}/>;
    if (!isUpdating(progress)) return null;
    const known = progress.step === "downloading" && progress.total > 0;
    const label = progress.step === "downloading" ? `Downloading ${name}…` : progress.step === "installing" ? `Installing ${name}…` : `Restarting ${name}…`;
    return (
        <div role="status" className="flex flex-col gap-2">
            <div className="flex justify-between text-sm">
                <span>{label}</span>
                {progress.step === "downloading" && known && (
                    <span className="text-default-500 tabular-nums">{formatFileSize(progress.received)} of {formatFileSize(progress.total)}</span>
                )}
            </div>
            <Progress size="sm" color="primary" aria-label={label} isIndeterminate={!known}
                      value={progress.step === "downloading" && known ? progress.received / progress.total * 100 : undefined}/>
        </div>
    );
}

function Confirm({title, children, onConfirm, onClose}: { title: string; children: ReactNode; onConfirm: () => void; onClose: () => void }) {
    return (
        <Modal isOpen onClose={onClose} backdrop="blur">
            <ModalContent>
                <ModalHeader>{title}</ModalHeader>
                <ModalBody className="text-sm text-default-600">{children}</ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Not now</Button>
                    <Button color="primary" onPress={() => {
                        onClose();
                        onConfirm();
                    }}>Update and restart</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/** Covers the page while the server is away, and loads the new one when it is back. */
export function Restarting({since}: { since: number }) {
    const [late, setLate] = useState(false);
    useEffect(() => {
        const timer = setInterval(() => {
            api.get<{ start_time: number }>("/status").then(s => {
                if (s.start_time !== since) window.location.reload();
            }).catch(() => {});
        }, 1500);
        const patience = setTimeout(() => setLate(true), 90_000);
        return () => {
            clearInterval(timer);
            clearTimeout(patience);
        };
    }, [since]);
    return (
        <Modal isOpen hideCloseButton isDismissable={false} isKeyboardDismissDisabled backdrop="blur">
            <ModalContent>
                <ModalBody className="items-center text-center py-10 gap-3">
                    <Spinner/>
                    <p className="font-semibold">Playarr is restarting</p>
                    <p className="text-sm text-default-500">
                        {late ? "This takes longer than it should. Check on the machine whether Playarr is running." : "This page loads again by itself."}
                    </p>
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}

function Checked({at}: { at: number | null }) {
    return <span className="text-xs text-default-500">{at ? `Checked ${formatDistanceToNowStrict(at * 1000)} ago` : "Not checked yet"}</span>;
}

function PlayarrCard() {
    const qc = useQueryClient();
    const {data, isLoading, error, isError} = usePlayarrUpdate();
    const [asking, setAsking] = useState(false);
    const started = useRef<number | null>(null);
    const put = (d: PlayarrUpdate) => qc.setQueryData(["updates", "playarr"], d);
    const onError = (e: Error) => void toast.error(e.message);
    const check = useMutation({
        mutationFn: updatesApi.check, onError,
        onSuccess: d => {
            put(d);
            if (!d.releases.length) toast.success("Playarr is up to date");
        },
    });
    const install = useMutation({
        mutationFn: async () => {
            started.current = (await api.get<{ start_time: number }>("/status")).start_time;
            return updatesApi.install();
        },
        onSuccess: put, onError,
    });
    const auto = useMutation({mutationFn: updatesApi.setCheck, onSuccess: put, onError});

    // Opened while someone else's update runs
    const busy = isUpdating(data?.progress);
    useEffect(() => {
        if (busy && started.current === null) api.get<{ start_time: number }>("/status").then(s => started.current ??= s.start_time).catch(() => {});
    }, [busy]);

    if (isLoading) return <Loading/>;
    if (!data) return <Problem text={(error as Error)?.message ?? "Couldn't read Playarr's version."}/>;
    const next = data.releases[0];
    // The last answer before it went away says "restarting", or it went too soon to say so
    const away = started.current !== null && (data.progress.step === "restarting" || (busy && isError));
    return (
        <SettingsCard id="playarr" title="Playarr" description={next ? `Version ${next.version} is available` : "This server"}
                      actions={<>
                          <Checked at={data.checked_at}/>
                          <Button size="sm" variant="flat" isLoading={check.isPending} isDisabled={busy} onPress={() => check.mutate()}>Check now</Button>
                          {next && !data.blocked && (
                              <Button size="sm" color="primary" isLoading={busy || install.isPending} onPress={() => setAsking(true)}
                                      startContent={busy ? undefined : <Icon icon="mdi:download" width="18"/>}>
                                  Update and restart
                              </Button>
                          )}
                      </>}>
            <Versions current={data.current} next={next?.version}/>
            {data.error && <Problem text={data.error}/>}
            <Steps progress={data.progress} name="Playarr"/>
            {next && data.blocked && (
                <div className="rounded-large bg-content2/60 p-4 flex flex-col gap-3 text-sm">
                    <p className="flex gap-2"><Icon icon="mdi:information-outline" width="18" className="shrink-0 mt-px text-default-500"/>{data.blocked.message}</p>
                    {data.blocked.command && (
                        <Snippet size="sm" symbol="" className="w-full" classNames={{pre: "whitespace-pre-wrap break-all"}}>{data.blocked.command}</Snippet>
                    )}
                </div>
            )}
            {data.releases.map(r => (
                <article key={r.version} className="border-t border-white/[0.06] pt-5 flex flex-col gap-3">
                    <header className="flex flex-wrap items-baseline gap-x-3">
                        <h3 className="font-semibold">What's new in {r.version}</h3>
                        {r.published_at && <span className="text-xs text-default-500">{format(new Date(r.published_at), "MMMM d, yyyy")}</span>}
                        {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">View on GitHub</a>}
                    </header>
                    {r.notes.trim() ? <Markdown text={r.notes}/> : <p className="text-sm text-default-500">This release has no notes.</p>}
                </article>
            ))}
            <Switch size="sm" isSelected={data.check} onValueChange={v => auto.mutate(v)} isDisabled={auto.isPending}
                    className="flex-row-reverse justify-between w-full max-w-none border-t border-white/[0.06] pt-4">
                <span className="block text-sm font-medium">Look for updates twice a day</span>
                <span className="block text-xs text-default-500">For Playarr on GitHub, and for Plex through your Plex server. Nothing is installed without you.</span>
            </Switch>
            {asking && next && (
                <Confirm title={`Update Playarr to ${next.version}?`} onClose={() => setAsking(false)} onConfirm={() => install.mutate()}>
                    <p>Playarr restarts, which takes a few seconds. Whatever plays through it and watch parties stop; downloads go on afterwards.</p>
                </Confirm>
            )}
            {away && <Restarting since={started.current!}/>}
        </SettingsCard>
    );
}

function Changes({title, items}: { title: string; items: string[] }) {
    if (!items.length) return null;
    return (
        <div className="flex flex-col gap-2">
            <h4 className="text-sm font-semibold">{title}</h4>
            <Markdown text={items.map(i => `- ${i}`).join("\n")}/>
        </div>
    );
}

function PlexCard() {
    const qc = useQueryClient();
    const {data, isLoading, isError, error} = usePlexUpdate();
    const {data: sessions} = useNowPlaying(true);
    const [asking, setAsking] = useState(false);
    const onSuccess = (d: PlexUpdate) => void qc.setQueryData(["updates", "plex"], d);
    const onError = (e: Error) => void toast.error(e.message);
    const check = useMutation({
        mutationFn: updatesApi.checkPlex, onError,
        onSuccess: d => {
            onSuccess(d);
            if (!d.release) toast.success("Plex is up to date");
        },
    });
    const install = useMutation({mutationFn: updatesApi.installPlex, onSuccess, onError});

    if (isLoading) return <Loading/>;
    if (!data) return <SettingsCard id="plex" title="Plex Media Server"><Problem text={(error as Error)?.message ?? "Couldn't read Plex's version."}/></SettingsCard>;
    const {release} = data;
    const busy = isUpdating(data.progress);
    const watching = sessions?.length ?? 0;
    return (
        <SettingsCard id="plex" title="Plex Media Server" description={release ? `Version ${short(release.version)} is available` : "Your Plex server"}
                      actions={<>
                          <Checked at={data.checked_at}/>
                          <Button size="sm" variant="flat" isLoading={check.isPending} isDisabled={busy} onPress={() => check.mutate()}>Check now</Button>
                          {release && data.can_install && (
                              <Button size="sm" color="primary" isLoading={busy || install.isPending} onPress={() => setAsking(true)}
                                      startContent={busy ? undefined : <Icon icon="mdi:download" width="18"/>}>
                                  Update and restart
                              </Button>
                          )}
                      </>}>
            <Versions current={data.version} next={release?.version}/>
            <Steps progress={data.progress} name="Plex"/>
            {busy && isError && <p className="text-sm text-default-500">Plex doesn't answer while it restarts.</p>}
            {release && !data.can_install && (
                <p className="rounded-large bg-content2/60 p-4 flex gap-2 text-sm">
                    <Icon icon="mdi:information-outline" width="18" className="shrink-0 mt-px text-default-500"/>
                    <span>
                        Plex can't install updates itself on this machine. Update it the way it was installed: a new container image, the package manager, or{" "}
                        {release.url ? <a href={release.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">the download from Plex</a> : "the download from Plex"}.
                    </span>
                </p>
            )}
            {release && (
                <div className="border-t border-white/[0.06] pt-5 flex flex-col gap-5">
                    <Changes title="New" items={release.added}/>
                    <Changes title="Fixed" items={release.fixed}/>
                    {!release.added.length && !release.fixed.length && <p className="text-sm text-default-500">This release has no notes.</p>}
                </div>
            )}
            {asking && release && (
                <Confirm title={`Update Plex to ${short(release.version)}?`} onClose={() => setAsking(false)} onConfirm={() => install.mutate()}>
                    <p>Plex downloads the update, installs it and restarts, which can take a few minutes.</p>
                    {watching > 0 && <p className="text-warning">{watching === 1 ? "1 stream is" : `${watching} streams are`} playing now and will stop.</p>}
                </Confirm>
            )}
        </SettingsCard>
    );
}

/** New versions of Playarr and of Plex Media Server: what changed, and installing them. */
export default function UpdatesPage() {
    return <div className="flex flex-col gap-6 max-w-5xl"><PlayarrCard/><PlexCard/></div>;
}
