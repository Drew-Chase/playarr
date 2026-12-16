import {useState} from "react";
import {Icon} from "@iconify-icon/react";
import type {PlexExtra} from "../../lib/types.ts";
import {formatDuration, plexImage} from "../../lib/utils.ts";
import ContentRow from "../layout/ContentRow.tsx";
import TrailerModal from "./TrailerModal.tsx";
import PosterImage from "./PosterImage.tsx";

/** Plex's extra kinds in the order they are shown. */
const KINDS: [subtype: string, label: string][] = [
    ["trailer", "Trailer"],
    ["behindTheScenes", "Behind the scenes"],
    ["featurette", "Featurette"],
    ["interview", "Interview"],
    ["deletedScene", "Deleted scene"],
    ["sceneOrSample", "Scene"],
    ["short", "Short"],
    ["musicVideo", "Music video"],
];
const LABELS = new Map(KINDS);
const rank = (e: PlexExtra) => {
    const at = KINDS.findIndex(([k]) => k === e.subtype);
    return at < 0 ? KINDS.length : at;
};
const WIDTH = 320;

/** A title's trailers, featurettes and scenes; each plays in a dialog. */
export default function ExtrasRow({extras}: { extras?: PlexExtra[] }) {
    const [playing, setPlaying] = useState<PlexExtra | null>(null);
    if (!extras?.length) return null;
    const sorted = [...extras].sort((a, b) => rank(a) - rank(b));

    return (
        <section className="mt-10 -mx-6 md:-mx-12 lg:-mx-16">
            <ContentRow title="Extras" itemWidth={WIDTH}>
                {sorted.map(extra => (
                    <button key={extra.ratingKey} type="button" onClick={() => setPlaying(extra)}
                            style={{width: WIDTH}}
                            className="group text-left scroll-snap-start transition-transform duration-200 hover:scale-105 focus-visible:outline-none">
                        <span className="relative block aspect-video rounded-xl overflow-hidden bg-content2 shadow-card ring-1 ring-white/5 group-hover:ring-2 group-hover:ring-primary/70 group-focus-visible:ring-2 group-focus-visible:ring-primary">
                            <PosterImage src={plexImage(extra.thumb, 480, 270)} alt="" variant="wide"/>
                            <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/40 transition-colors">
                                <Icon icon="mdi:play-circle" width="48" className="text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"/>
                            </span>
                            {extra.duration > 0 && (
                                <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white">
                                    {formatDuration(extra.duration)}
                                </span>
                            )}
                        </span>
                        <span className="block mt-2 px-1">
                            <span className="block text-sm font-semibold truncate" title={extra.title}>{extra.title}</span>
                            <span className="block text-xs text-default-400">{LABELS.get(extra.subtype) ?? "Extra"}</span>
                        </span>
                    </button>
                ))}
            </ContentRow>
            <TrailerModal isOpen={!!playing} onClose={() => setPlaying(null)} title={playing?.title ?? ""}
                          source={playing ? {kind: "plex", ratingKey: playing.ratingKey} : null}/>
        </section>
    );
}
