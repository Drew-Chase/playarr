// Logs on the TV, the phone's (apps/mobile/src/server/status.tsx): Playarr's
// or Plex's log, which file, and which levels, newest first. A line opens in
// full in a panel. Shown a hundred at a time, so a long log doesn't build
// hundreds of focusable rows at once. Needs settings.manage.
import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {type LogEntry, type LogLevel, type LogSource, logsApi} from "@playarr/core";
import {formatBytes, LOG_LEVEL_COLOR, LOG_LEVELS} from "@playarr/app-native";
import {ChoiceRow, Empty, Failed, Group, ListRow, Loading, Note, SectionPage} from "../kit";
import {LongPanel, PanelLine, Segments} from "./ui";

/** How many lines are read, as on the phone. */
const READ = 300;
const STEP = 100;

export default function Logs() {
    const [source, setSource] = useState<LogSource>("playarr");
    const [level, setLevel] = useState("all");
    const [shownCount, setShownCount] = useState(STEP);
    const [line, setLine] = useState<LogEntry | null>(null);
    const files = useQuery({queryKey: ["logs", source, "files"], queryFn: () => logsApi.files(source)});
    const [chosen, setChosen] = useState<string | null>(null);
    const file = chosen && files.data?.some(f => f.name === chosen) ? chosen : files.data?.[0]?.name;
    const entries = useQuery({
        queryKey: ["logs", source, file, level],
        queryFn: () => logsApi.entries(source, {file: file!, level: level === "all" ? null : level as LogLevel, q: "", limit: READ}),
        enabled: !!file,
    });
    const lines = [...entries.data?.lines ?? []].reverse();
    const reset = () => setShownCount(STEP);
    return (
        <SectionPage>
            <Group>
                <Segments label="Log of" options={[{key: "playarr" as LogSource, title: "Playarr"}, {key: "plex" as LogSource, title: "Plex"}]} value={source}
                          onChange={k => {
                              setSource(k);
                              setChosen(null);
                              reset();
                          }}/>
                {files.data && files.data.length > 1 ? (
                    <ChoiceRow label="File" icon="mdi:file-document-outline" value={file ?? ""}
                               options={files.data.map(f => ({value: f.name, label: f.name, detail: formatBytes(f.size)}))}
                               onChange={name => {
                                   setChosen(name);
                                   reset();
                               }}/>
                ) : null}
                <Segments label="Show" options={LOG_LEVELS} value={level} onChange={k => {
                    setLevel(k);
                    reset();
                }}/>
            </Group>
            {entries.data ? <Note>{`Newest first · ${lines.length} of ${entries.data.total.toLocaleString()} lines`}</Note> : null}
            {files.isLoading || entries.isLoading ? <Loading/> : files.error ? (
                <Failed title="Can't read the logs" error={files.error} onRetry={() => void files.refetch()}/>
            ) : entries.error ? (
                <Failed title="Can't read the log" error={entries.error} onRetry={() => void entries.refetch()}/>
            ) : !lines.length ? <Empty icon="mdi:text-box-outline" title="Nothing logged"/> : (
                <Group>
                    {lines.slice(0, shownCount).map((l, i) => (
                        <ListRow key={i} title={l.text} meta={[l.level?.toUpperCase(), l.time]} chevron={false}
                                 icon={l.level === "error" ? "mdi:alert-circle" : l.level === "warn" ? "mdi:alert" : "mdi:circle-small"}
                                 iconColor={l.level ? LOG_LEVEL_COLOR[l.level] : undefined} onPress={() => setLine(l)}
                                 // Nearing the end draws the next hundred, so no "Show more" row goes away with focus on it
                                 onFocus={i >= shownCount - 5 && lines.length > shownCount ? () => setShownCount(n => Math.max(n, i + 5 + STEP)) : undefined}/>
                    ))}
                </Group>
            )}
            <LongPanel isOpen={!!line} onClose={() => setLine(null)} title={line?.level ? `${line.level.toUpperCase()}${line.time ? ` · ${line.time}` : ""}` : line?.time ?? "Log line"}>
                {line ? <PanelLine title={line.text}/> : null}
            </LongPanel>
        </SectionPage>
    );
}
