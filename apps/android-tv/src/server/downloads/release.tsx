// A release name on the TV: the phone's ReleaseTitle
// (apps/mobile/src/server/downloader/shared.tsx) as a title, a line of facts
// and the raw name, for ListRow and the details panels.
import {Text, View} from "react-native";
import {parseReleaseName, type QueueJob} from "@playarr/core";
import {formatSpeed, TONE, type Tone as DownloadTone} from "@playarr/app-native";
import {textStyle} from "../../Page";
import type {Tone} from "../kit";

/** "Show Name", "S01E02 · 1080p" and the raw name. */
export function releaseParts(name: string): { title: string; tags: string; raw: string } {
    const r = parseReleaseName(name);
    return {title: r.title || name, tags: [r.episode ?? r.year, r.quality].filter(Boolean).join(" · "), raw: name};
}

/** The release read as title and tags, with the raw name under it: the head of a details panel. */
export function ReleaseHead({name}: { name: string }) {
    const r = releaseParts(name);
    return (
        <View className="gap-0.5 px-1">
            <Text className="text-foreground font-semibold" style={textStyle("body")}>{r.title}</Text>
            {r.tags ? <Text className="text-default-600" style={textStyle("meta")}>{r.tags}</Text> : null}
            <Text className="text-default-500" style={textStyle("meta")} selectable>{r.raw}</Text>
        </View>
    );
}

/** A downloader status tone as the kit's chip tone. */
export const CHIP_TONE: Record<DownloadTone, Tone> = {
    active: "primary", paused: "warning", waiting: "default", processing: "primary", done: "success", failed: "danger",
};

/** The tone's icon and colour, for a ListRow. */
export const toneIcon = (tone: DownloadTone) => ({icon: TONE[tone].icon, iconColor: TONE[tone].color});

/** A queue job's state line, as the phone writes it. */
export function jobLine(job: QueueJob, eta: string | null): (string | null)[] {
    return [
        job.speed > 0 ? formatSpeed(job.speed) : null,
        eta && job.status === "downloading" ? `${eta} left` : null,
        job.priority !== "normal" ? job.priority : null,
        job.category || null,
        job.waiting && job.status === "queued" ? job.waiting : null,
        job.missing_articles > 0 ? `${job.missing_articles} missing articles` : null,
    ];
}
