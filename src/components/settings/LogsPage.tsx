import {Button, Input, Select, SelectItem, Spinner, Switch, Tab, Tabs, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {memo, useLayoutEffect, useRef, useState} from "react";
import {useSearchParams} from "react-router-dom";
import {toast} from "sonner";
import {type LogEntry, type LogLevel, logsApi, type LogSource} from "../../lib/logs.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {useDebounced} from "../media/RuleRow.tsx";
import {Problem} from "./SettingsKit.tsx";

const PAGE = 500;
const MOST = 5000;

const LEVELS: [string, string][] = [["all", "Everything"], ["debug", "Debug and up"], ["info", "Info and up"], ["warn", "Warnings and errors"], ["error", "Errors only"]];
const LOOK: Record<LogLevel, [string, string]> = {
    error: ["Error", "text-danger"], warn: ["Warn", "text-warning"], info: ["Info", "text-primary"],
    debug: ["Debug", "text-default-500"], trace: ["Trace", "text-default-400"],
};

/** `text` with every `find` marked. */
function Marked({text, find}: { text: string; find: string }) {
    if (!find) return text;
    const parts = [];
    const lower = text.toLowerCase();
    let at = 0;
    for (let i = lower.indexOf(find); i >= 0; i = lower.indexOf(find, at)) {
        parts.push(text.slice(at, i), <mark key={i} className="rounded-sm bg-primary/30 text-foreground">{text.slice(i, i + find.length)}</mark>);
        at = i + find.length;
    }
    return <>{parts}{text.slice(at)}</>;
}

const Entry = memo(function Entry({entry, find}: { entry: LogEntry; find: string }) {
    const [label, color] = entry.level ? LOOK[entry.level] : ["", ""];
    // The day is the file's; the time tells entries apart
    const [, day, time] = /^(.*\d)[ T](\d\d:\d\d:\d\d.*)$/.exec(entry.time ?? "") ?? [];
    return (
        <li className={`flex flex-wrap md:flex-nowrap gap-x-3 px-4 py-1 hover:bg-white/[0.04] ${entry.level === "error" ? "bg-danger/[0.07]" : ""}`}
            style={{contentVisibility: "auto", containIntrinsicSize: "auto 28px"}}>
            {entry.time && <time title={day} className="shrink-0 text-default-400 tabular-nums">{time ?? entry.time}</time>}
            {label && <span className={`w-11 shrink-0 font-semibold ${color}`}>{label}</span>}
            <span className="min-w-0 basis-full md:basis-auto whitespace-pre-wrap [overflow-wrap:anywhere]"><Marked text={entry.text} find={find}/></span>
        </li>
    );
});

/** Playarr's own log and Plex's: filtered by level, searched, followed and downloaded. */
export default function LogsPage() {
    const qc = useQueryClient();
    const [params, setParams] = useSearchParams();
    const source: LogSource = params.get("source") === "plex" ? "plex" : "playarr";
    const [chosen, setChosen] = useState<Record<LogSource, string>>({playarr: "", plex: ""});
    const [level, setLevel] = useState("all");
    const [search, setSearch] = useState("");
    const [limit, setLimit] = useState(PAGE);
    const [follow, setFollow] = useState(true);
    const q = useDebounced(search.trim(), 300);

    const files = useQuery({queryKey: ["logs", source, "files"], queryFn: () => logsApi.files(source), retry: false, staleTime: 60_000});
    const file = files.data?.find(f => f.name === chosen[source])?.name ?? files.data?.[0]?.name ?? "";
    // Only the file being written grows
    const live = follow && source === "playarr" && file === files.data?.[0]?.name;
    const entries = useQuery({
        queryKey: ["logs", source, "entries", file, level, q, limit],
        queryFn: () => logsApi.entries(source, {file, level: level === "all" ? null : level as LogLevel, q, limit}),
        enabled: !!file, retry: false, refetchInterval: live ? 3000 : false,
        // Keep what is shown while the filter changes, but never another log's
        placeholderData: (old, query) => query?.queryKey[1] === source && query.queryKey[3] === file ? keepPreviousData(old) : undefined,
    });
    const reload = useMutation({
        mutationFn: async () => {
            qc.setQueryData(["logs", source, "files"], await logsApi.files(source, true));
            await qc.invalidateQueries({queryKey: ["logs", source, "entries"]});
        },
        onError: e => void toast.error(e.message),
    });

    // Stay at the newest entry unless someone scrolled up to read
    const box = useRef<HTMLOListElement>(null);
    const atEnd = useRef(true);
    const height = useRef(0);
    const shown = `${source}/${file}/${level}/${q}`;
    const last = useRef(shown);
    const lines = entries.data?.lines;
    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        if (last.current !== shown) atEnd.current = true;
        if (atEnd.current) el.scrollTop = el.scrollHeight;
        // Older entries came in above: keep the place
        else if (el.scrollTop < 40 && el.scrollHeight > height.current) el.scrollTop += el.scrollHeight - height.current;
        last.current = shown;
        height.current = el.scrollHeight;
    }, [lines, shown]);

    const error = files.error ?? entries.error;
    const older = entries.data && lines!.length < entries.data.total && limit < MOST;
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
                <Tabs aria-label="Whose log" radius="full" size="sm" color="primary" selectedKey={source}
                      onSelectionChange={k => {
                          if (k === source) return;
                          setLimit(PAGE);
                          setParams(k === "plex" ? {source: "plex"} : {}, {replace: true});
                      }}
                      classNames={{tabList: "bg-content2/80 ring-1 ring-white/5 p-1", tab: "px-4 h-8", tabContent: "font-semibold text-default-600"}}>
                    <Tab key="playarr" title="Playarr"/>
                    <Tab key="plex" title="Plex"/>
                </Tabs>
                <Select aria-label="File" size="sm" className="w-full sm:w-72" disallowEmptySelection isDisabled={!files.data?.length} selectedKeys={file ? [file] : []}
                        onChange={e => {
                            setLimit(PAGE);
                            setChosen({...chosen, [source]: e.target.value});
                        }}>
                    {(files.data ?? []).map(f => <SelectItem key={f.name} textValue={f.name} description={formatFileSize(f.size)}>{f.name}</SelectItem>)}
                </Select>
                <Select aria-label="Level" size="sm" className="w-full sm:w-48" disallowEmptySelection selectedKeys={[level]} onChange={e => setLevel(e.target.value)}>
                    {LEVELS.map(([k, name]) => <SelectItem key={k}>{name}</SelectItem>)}
                </Select>
                <Input aria-label="Search the log" placeholder="Search" size="sm" className="w-full sm:w-auto sm:flex-1 sm:min-w-48" value={search} onValueChange={setSearch}
                       isClearable startContent={<Icon icon="mdi:magnify" width="18" className="text-default-400"/>}/>
                <div className="flex items-center gap-1 ml-auto">
                    {source === "playarr" && <Switch size="sm" isSelected={follow} onValueChange={setFollow} className="mr-2"><span className="text-sm">Follow</span></Switch>}
                    <Tooltip content={source === "plex" ? "Get the logs from Plex again" : "Read the log again"} closeDelay={0}>
                        <Button isIconOnly size="sm" variant="flat" aria-label="Refresh" isLoading={reload.isPending} onPress={() => reload.mutate()}><Icon icon="mdi:refresh" width="18"/></Button>
                    </Tooltip>
                    <Tooltip content="Download this log" closeDelay={0}>
                        <Button isIconOnly size="sm" variant="flat" aria-label="Download" isDisabled={!file} as="a" href={logsApi.downloadUrl(source, file)} download>
                            <Icon icon="mdi:download" width="18"/>
                        </Button>
                    </Tooltip>
                </div>
            </div>

            {error ? <Problem text={error.message}/> : files.isLoading || entries.isLoading ? (
                <div className="flex flex-col items-center gap-3 py-24">
                    <Spinner/>
                    {source === "plex" && files.isLoading && <p className="text-sm text-default-500">Plex is gathering its logs. This can take a moment.</p>}
                </div>
            ) : !file ? (
                <p className="py-24 text-center text-default-500">{source === "playarr" ? "Playarr hasn't written a log yet. Check that it may write beside its config file." : "Plex has no logs."}</p>
            ) : !lines?.length ? (
                <p className="py-24 text-center text-default-500">{level !== "all" || q ? "Nothing in this log matches." : "This log is empty."}</p>
            ) : (
                <>
                    <ol ref={box} tabIndex={0} aria-label="Log entries" onScroll={e => {
                            const el = e.currentTarget;
                            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
                        }}
                        className={`h-[calc(100dvh-22rem)] min-h-96 overflow-y-auto rounded-large bg-content1/60 ring-1 ring-white/5 py-2 font-mono text-xs leading-relaxed focus-visible:outline-2 focus-visible:outline-primary ${entries.isPlaceholderData ? "opacity-60" : ""}`}>
                        {older && (
                            <li className="flex justify-center py-2">
                                <Button size="sm" radius="full" variant="flat" className="font-sans" isLoading={entries.isPlaceholderData} onPress={() => {
                                    atEnd.current = false;
                                    box.current!.scrollTop = 0;
                                    setLimit(l => Math.min(MOST, l + PAGE * 2));
                                }}>Show older</Button>
                            </li>
                        )}
                        {lines.map((l, i) => <Entry key={entries.data!.total - lines.length + i} entry={l} find={q.toLowerCase()}/>)}
                    </ol>
                    <p className="text-xs text-default-500 tabular-nums">
                        {entries.data!.total > lines.length ? `The last ${lines.length.toLocaleString()} of ${entries.data!.total.toLocaleString()} entries` : `${lines.length.toLocaleString()} ${lines.length === 1 ? "entry" : "entries"}`}
                        {level !== "all" || q ? " that match" : ""}
                    </p>
                </>
            )}
        </div>
    );
}
