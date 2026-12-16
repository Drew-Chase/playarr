import {Chip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import type {ReactNode} from "react";
import type {PlexNowPlaying, PlexStreamInfo} from "../../lib/types.ts";

const DECISION: Record<string, { label: string; icon: string; tone: string }> = {
    directplay: {label: "Direct Play", icon: "mdi:play-circle-outline", tone: "text-success"},
    copy: {label: "Direct Stream", icon: "mdi:swap-horizontal", tone: "text-primary"},
    transcode: {label: "Transcode", icon: "mdi:cog-transfer-outline", tone: "text-warning"},
    burn: {label: "Burn in", icon: "mdi:fire", tone: "text-warning"},
};

const mbps = (kbps?: number | null) => kbps ? `${(kbps / 1000).toFixed(kbps >= 10_000 ? 0 : 1)} Mbps` : null;

function Row({label, children}: { label: string; children: ReactNode }) {
    return (
        <>
            <dt className="text-default-500">{label}</dt>
            <dd className="min-w-0 text-foreground/90">{children}</dd>
        </>
    );
}

function Stream({info}: { info: PlexStreamInfo }) {
    const d = DECISION[info.decision] ?? DECISION.directplay;
    return (
        <div className="min-w-0">
            <p className="truncate" title={info.title}>{info.title}</p>
            <p className={`flex items-center gap-1 text-xs ${d.tone}`}>
                <Icon icon={d.icon} width="14" aria-hidden/>
                <span>{d.label}</span>
                {info.target && <span className="text-default-500 truncate">→ {info.target}</span>}
            </p>
            {info.reasons.length > 0 && (
                <ul className="mt-0.5 text-xs text-default-500 list-disc pl-4 space-y-0.5">
                    {info.reasons.map(r => <li key={r}>{r}</li>)}
                </ul>
            )}
        </div>
    );
}

/** The "more info" panel of a Now playing card: player, connection, and how
 *  each stream reaches the player, like Plex's dashboard. */
export default function SessionDetails({s}: { s: PlexNowPlaying }) {
    const d = s.details;
    const remote = d.location ? d.location === "wan" : !s.local;
    const address = remote ? d.publicAddress || d.address : d.address;
    const player = [s.product, d.productVersion].filter(Boolean).join(" ");
    const device = [d.device, [d.platform, d.platformVersion].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
    const t = d.transcode;
    const hardware = t && (t.hwDecoding || t.hwEncoding)
        ? [t.hwDecoding && `decode ${t.hwDecoding}`, t.hwEncoding && `encode ${t.hwEncoding}`].filter(Boolean).join(", ")
        : null;

    return (
        <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-sm">
            <Row label="Player">
                <p className="truncate">{player || s.player}</p>
                {device && <p className="text-xs text-default-500 truncate">{device}</p>}
            </Row>
            <Row label="Connection">
                <p className="flex flex-wrap items-center gap-1.5">
                    <span>{remote ? "Remote" : "Local"}</span>
                    {address && <span className="text-default-500 font-mono text-xs">{address}</span>}
                    {d.secure && <Chip size="sm" variant="flat" className="h-5" startContent={<Icon icon="mdi:lock" width="12" className="ml-1"/>}>Secure</Chip>}
                    {d.relayed && <Chip size="sm" variant="flat" color="warning" className="h-5">Relayed</Chip>}
                </p>
            </Row>
            <Row label="Bandwidth">
                <p>
                    {mbps(s.bandwidthKbps) ?? "Unknown"}
                    {(d.mediaBitrate || d.container) && (
                        <span className="text-default-500"> · file {[mbps(d.mediaBitrate), d.container].filter(Boolean).join(" ")}</span>
                    )}
                </p>
            </Row>
            {d.video && <Row label="Video"><Stream info={d.video}/></Row>}
            {d.audio && <Row label="Audio"><Stream info={d.audio}/></Row>}
            {d.subtitle && <Row label="Subtitles"><Stream info={d.subtitle}/></Row>}
            {t && (
                <Row label="Transcoder">
                    <p>
                        {t.speed != null ? `${t.speed.toFixed(1)}× real time` : "Running"}
                        {t.throttled && <span className="text-default-500"> · throttled (far enough ahead)</span>}
                    </p>
                    <p className="text-xs text-default-500">
                        {hardware ? `Hardware: ${hardware}${t.hwFullPipeline ? " (full pipeline)" : ""}` : "Software (no hardware acceleration)"}
                        {t.container && ` · ${t.container}${t.protocol ? ` over ${t.protocol.toUpperCase()}` : ""}`}
                    </p>
                </Row>
            )}
        </dl>
    );
}
