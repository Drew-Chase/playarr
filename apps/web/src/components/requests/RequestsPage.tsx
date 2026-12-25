import {useEffect, useState} from "react";
import type {ReactNode} from "react";
import {
    Avatar, Button, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, NumberInput, Pagination, Select, SelectItem, SelectSection, Tab, Tabs, Textarea,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {Link, useSearchParams} from "react-router-dom";
import {useRadarrProfiles, useSonarrProfiles} from "@playarr/core";
import {useDecideRequest, useMyRequests, useRequestLimits, useRequests, useSetRequestLimit} from "../../hooks/useRequests.ts";
import type {RequestLimit, RequestOptions, RequestStatus, TitleRequest} from "../../lib/requests.ts";
import {tmdbImage} from "../../lib/utils.ts";
import {Loading, Problem, SettingsCard} from "../settings/SettingsKit.tsx";
import RequestOptionsForm, {optionLabel} from "./RequestOptionsForm.tsx";

const STATUS: Record<RequestStatus, { label: string; color: "warning" | "primary" | "success" | "danger" | "default" }> = {
    pending: {label: "Waiting", color: "warning"},
    adding: {label: "Being added", color: "default"},
    approved: {label: "Approved", color: "default"},
    available: {label: "Ready to watch", color: "success"},
    denied: {label: "Denied", color: "danger"},
};

const EMPTY: Record<string, string> = {
    pending: "Nothing waits for approval.",
    approved: "No approved titles are on their way.",
    available: "No requested titles have arrived yet.",
    denied: "Nothing was denied.",
};

const when = (seconds: number) => {
    const minutes = Math.max(0, Date.now() / 60_000 - seconds / 60);
    if (minutes < 2) return "just now";
    if (minutes < 60) return `${Math.round(minutes)} min ago`;
    if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
    if (minutes < 1440 * 14) return `${Math.round(minutes / 1440)} days ago`;
    return new Date(seconds * 1000).toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
};

/** One request: the title, who wants it, and what can be done about it. */
function RequestRow({request: r, details, children}: { request: TitleRequest; details: ReactNode; children?: ReactNode }) {
    const status = STATUS[r.status];
    return (
        <li className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-3 py-3">
            <Link to={`/detail/tmdb/${r.mediaType}/${r.tmdbId}`} className="shrink-0 w-12 h-[72px] rounded-md overflow-hidden bg-content2 flex items-center justify-center">
                {r.poster ? <img src={tmdbImage(r.poster, "w92")} alt="" loading="lazy" className="w-full h-full object-cover"/>
                    : <Icon icon={r.mediaType === "movie" ? "mdi:movie-open-outline" : "mdi:television-classic"} width="20" className="text-default-400"/>}
            </Link>
            <div className="flex-1 min-w-[180px]">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link to={`/detail/tmdb/${r.mediaType}/${r.tmdbId}`} className="font-medium hover:underline underline-offset-2">{r.title}</Link>
                    <span className="text-sm text-default-500">{[r.year, r.mediaType === "movie" ? "Movie" : "Show"].filter(Boolean).join(" · ")}</span>
                    {r.status !== "pending" && <Chip size="sm" variant="flat" color={status.color}>{status.label}</Chip>}
                </div>
                <div className="text-sm text-default-500 mt-1">{details}</div>
                {r.reason && <p className="text-sm mt-1">“{r.reason}”</p>}
            </div>
            {children && <div className="flex items-center gap-2 ml-auto">{children}</div>}
        </li>
    );
}

function DecisionModal({request, mode, onClose}: { request: TitleRequest; mode: "edit" | "deny"; onClose: () => void }) {
    const decide = useDecideRequest();
    const [options, setOptions] = useState<RequestOptions>(request.options);
    const [reason, setReason] = useState("");
    const done = {onSuccess: onClose};
    return (
        <Modal isOpen onClose={onClose} size="lg" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader>{mode === "edit" ? `Change the request for ${request.title}` : `Deny ${request.title}?`}</ModalHeader>
                <ModalBody>
                    {mode === "edit" ? <RequestOptionsForm mediaType={request.mediaType} options={options} onChange={setOptions}/>
                        : <Textarea label="Reason" placeholder="Optional" description={`${request.user?.title ?? "The person who asked"} will see this.`}
                                    maxLength={300} value={reason} onValueChange={setReason} autoFocus/>}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    {mode === "deny"
                        ? <Button color="danger" isLoading={decide.isPending} onPress={() => decide.mutate({kind: "deny", request, reason}, done)}>Deny</Button>
                        : <>
                            <Button variant="flat" isDisabled={decide.isPending} onPress={() => decide.mutate({kind: "edit", request, options}, done)}>Save</Button>
                            <Button color="primary" isLoading={decide.isPending} onPress={() => decide.mutate({kind: "approve", request, options}, done)}>Save and approve</Button>
                        </>}
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function Queue({status}: { status: string }) {
    const [page, setPage] = useState(0);
    const {data, isLoading, isError} = useRequests(status, page);
    const decide = useDecideRequest();
    const [open, setOpen] = useState<{ request: TitleRequest; mode: "edit" | "deny" } | null>(null);
    const {data: movieProfiles} = useRadarrProfiles();
    const {data: showProfiles} = useSonarrProfiles();
    // Deciding the last request on the last page leaves that page empty
    useEffect(() => {
        if (page > 0 && data && !data.items.length) setPage(Math.max(0, Math.ceil(data.total / data.pageSize) - 1));
    }, [page, data]);
    if (isLoading) return <Loading/>;
    if (isError) return <Problem text="The requests didn't load."/>;
    if (!data?.items.length) return <p className="py-16 text-center text-default-500">{EMPTY[status]}</p>;
    const busy = (r: TitleRequest, kind: string) => decide.isPending && decide.variables.request.id === r.id && decide.variables.kind === kind;
    return (
        <>
            <ul className="flex flex-col divide-y divide-white/[0.06]">
                {data.items.map(r => {
                    const profile = (r.mediaType === "movie" ? movieProfiles : showProfiles)?.find(p => p.id === r.options.qualityProfileId)?.name;
                    const chosen = [optionLabel(r.mediaType, r.options.monitor), profile, r.options.rootFolderPath].filter(Boolean).join(" · ");
                    return (
                        <RequestRow key={r.id} request={r} details={
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <Avatar src={r.user?.thumb ?? undefined} name={r.user?.title} className="w-5 h-5 text-[10px]"/>
                                <span className="text-foreground">{r.user?.title}</span>
                                <span>{when(r.requestedAt)}</span>
                                {chosen && <span>· {chosen}</span>}
                                {r.decidedBy && r.status !== "pending" && <span>· {r.status === "denied" ? "denied" : "approved"} by {r.decidedBy}</span>}
                            </span>
                        }>
                            {r.status === "pending" ? <>
                                <Button size="sm" variant="light" isIconOnly aria-label={`Change the request for ${r.title}`} onPress={() => setOpen({request: r, mode: "edit"})}>
                                    <Icon icon="mdi:tune-variant" width="18"/>
                                </Button>
                                <Button size="sm" variant="flat" onPress={() => setOpen({request: r, mode: "deny"})}>Deny</Button>
                                <Button size="sm" color="primary" isLoading={busy(r, "approve")} isDisabled={decide.isPending}
                                        onPress={() => decide.mutate({kind: "approve", request: r})}>Approve</Button>
                            </> : r.status !== "adding" && (
                                <Button size="sm" variant="light" isIconOnly aria-label={`Remove the request for ${r.title} from the list`} isLoading={busy(r, "remove")}
                                        onPress={() => decide.mutate({kind: "remove", request: r})}>
                                    <Icon icon="mdi:close" width="18"/>
                                </Button>
                            )}
                        </RequestRow>
                    );
                })}
            </ul>
            {data.total > data.pageSize && (
                <Pagination className="mt-5 self-center" total={Math.ceil(data.total / data.pageSize)} page={page + 1} onChange={p => setPage(p - 1)}/>
            )}
            {open && <DecisionModal key={open.request.id} request={open.request} mode={open.mode} onClose={() => setOpen(null)}/>}
        </>
    );
}

const NO_LIMIT: RequestLimit = {movies: null, shows: null, days: 7};

function LimitRow({name, hint, value, onSave, isSaving}: { name: string; hint?: string; value?: RequestLimit; onSave: (limit: RequestLimit) => void; isSaving: boolean }) {
    const [draft, setDraft] = useState(value ?? NO_LIMIT);
    const saved = value ?? NO_LIMIT;
    const changed = draft.movies !== saved.movies || draft.shows !== saved.shows || (draft.days !== saved.days && (draft.movies !== null || draft.shows !== null));
    const number = (text: string) => text.trim() === "" || !Number.isFinite(Number(text)) ? null : Math.max(0, Math.floor(Number(text)));
    return (
        <li className="flex flex-wrap items-center gap-3 py-3">
            <div className="flex-1 min-w-[140px]">
                <p className="text-sm font-medium">{name}</p>
                {hint && <p className="text-xs text-default-500">{hint}</p>}
            </div>
            <Input size="sm" type="number" min={0} label="Movies" placeholder="No limit" className="w-24" value={draft.movies?.toString() ?? ""}
                   onValueChange={v => setDraft(d => ({...d, movies: number(v)}))}/>
            <Input size="sm" type="number" min={0} label="Shows" placeholder="No limit" className="w-24" value={draft.shows?.toString() ?? ""}
                   onValueChange={v => setDraft(d => ({...d, shows: number(v)}))}/>
            <NumberInput size="sm" label="Every" endContent={<span className="text-xs text-default-500">days</span>} hideStepper minValue={1} maxValue={365} className="w-28"
                         aria-label="Days" value={draft.days} onValueChange={days => Number.isFinite(days) && setDraft(d => ({...d, days}))}/>
            <Button size="sm" color="primary" variant={changed ? "solid" : "flat"} isDisabled={!changed} isLoading={isSaving} onPress={() => onSave(draft)}>Save</Button>
        </li>
    );
}

function Limits() {
    const {data, isLoading, isError} = useRequestLimits();
    const save = useSetRequestLimit();
    const [added, setAdded] = useState<string[]>([]);
    if (isLoading) return <Loading/>;
    if (isError || !data) return <Problem text="The limits didn't load."/>;
    const row = (subject: { id: string; name: string }, hint?: string) => (
        <LimitRow key={`${subject.id}${JSON.stringify(data.limits[subject.id])}`} name={subject.name} hint={hint} value={data.limits[subject.id]}
                  isSaving={save.isPending && save.variables.subject === subject.id} onSave={limit => save.mutate({subject: subject.id, limit})}/>
    );
    const people = data.people.filter(p => data.limits[p.id] || added.includes(p.id));
    const others = data.people.filter(p => !people.includes(p));
    return (
        <div className="flex flex-col gap-6">
            <SettingsCard id="role-limits" title="Limits for roles" description="How many titles each person with the role may request. Denied requests don't count, and people who approve requests have no limit.">
                <ul className="flex flex-col divide-y divide-white/[0.06] -my-2">{data.roles.map(r => row(r))}</ul>
            </SettingsCard>
            <SettingsCard id="people-limits" title="Limits for one person" description="Used instead of their role's. Clear both numbers to go back to the role's."
                          actions={others.length > 0 && (
                              <Select aria-label="Add a person" placeholder="Add a person" size="sm" className="w-52" selectedKeys={[]}
                                      onSelectionChange={keys => {
                                          const id = Array.from(keys)[0];
                                          if (id) setAdded(a => [...a, String(id)]);
                                      }}>
                                  <SelectSection>{others.map(p => <SelectItem key={p.id}>{p.name}</SelectItem>)}</SelectSection>
                              </Select>
                          )}>
                {people.length ? <ul className="flex flex-col divide-y divide-white/[0.06] -my-2">{people.map(p => row(p))}</ul>
                    : <p className="text-sm text-default-500">Everyone has their role's limit.</p>}
            </SettingsCard>
        </div>
    );
}

const TABS = [["pending", "Waiting"], ["approved", "Approved"], ["available", "Arrived"], ["denied", "Denied"], ["limits", "Limits"]] as const;

/** Everyone's requests, for people who may approve them. */
export function RequestQueue() {
    const [params, setParams] = useSearchParams();
    const tab = TABS.find(([id]) => id === params.get("show"))?.[0] ?? "pending";
    return (
        <div className="flex flex-col">
            <div className="overflow-x-auto mb-4">
                <Tabs aria-label="Requests" radius="full" size="sm" color="primary" selectedKey={tab}
                      onSelectionChange={k => k !== tab && setParams(k === "pending" ? {} : {show: String(k)}, {replace: true})}
                      classNames={{tabList: "bg-content2/80 ring-1 ring-white/5 p-1", tab: "px-4 h-8", tabContent: "font-semibold text-default-600"}}>
                    {TABS.map(([id, title]) => <Tab key={id} title={title}/>)}
                </Tabs>
            </div>
            {tab === "limits" ? <Limits/> : <Queue key={tab} status={tab}/>}
        </div>
    );
}

/** The signed-in user's own requests. */
export function MyRequests() {
    const {data, isLoading, isError} = useMyRequests();
    const decide = useDecideRequest();
    if (isLoading) return <Loading/>;
    if (isError) return <Problem text="Your requests didn't load."/>;
    if (!data?.length) {
        return (
            <div className="flex flex-col items-center text-center py-16 gap-3">
                <Icon icon="mdi:movie-plus-outline" width="36" className="text-default-400"/>
                <p className="font-semibold">You haven't requested anything</p>
                <p className="text-sm text-default-500 max-w-sm">Open a movie or show that isn't in the library and choose Request.</p>
                <Button as={Link} to="/search" radius="full" color="primary" variant="flat" className="font-semibold">Find something</Button>
            </div>
        );
    }
    const story = (r: TitleRequest) => r.status === "pending" ? `Requested ${when(r.requestedAt)}, waiting for approval`
        : r.status === "available" ? `Arrived ${when(r.availableAt ?? r.requestedAt)}`
            : r.status === "denied" ? `Denied ${when(r.decidedAt ?? r.requestedAt)}`
                : r.status === "approved" ? "It will be here once it's out and downloaded" : "Being added";
    return (
        <ul className="flex flex-col divide-y divide-white/[0.06]">
            {data.map(r => (
                <RequestRow key={r.id} request={r} details={story(r)}>
                    {r.status === "pending" && (
                        <Button size="sm" variant="flat" isLoading={decide.isPending && decide.variables.request.id === r.id}
                                onPress={() => decide.mutate({kind: "remove", request: r})}>Take back</Button>
                    )}
                </RequestRow>
            ))}
        </ul>
    );
}
