import {Button, Popover, PopoverContent, PopoverTrigger} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {keepPreviousData, useQuery} from "@tanstack/react-query";
import {useDebounce} from "../../hooks/useDebounce.ts";
import {arrApi, type ArrService} from "../../lib/arr.ts";
import {humanize} from "./SettingsKit.tsx";

type Json = Record<string, unknown>;

/** The building blocks people use most; the arr accepts more. */
const TOKENS: Record<ArrService, { title: string; tokens: string[] }[]> = {
    sonarr: [
        {title: "Series", tokens: ["{Series Title}", "{Series CleanTitle}", "{Series TitleYear}", "{Series TitleThe}", "{Series Year}", "{TvdbId}", "{ImdbId}"]},
        {title: "Episode", tokens: ["{season:00}", "{episode:00}", "{absolute:000}", "{Air-Date}", "{Episode Title}", "{Episode CleanTitle}"]},
        {title: "Quality and release", tokens: ["{Quality Full}", "{Quality Title}", "{Custom Formats}", "{Release Group}", "{MediaInfo VideoCodec}", "{MediaInfo VideoDynamicRangeType}", "{MediaInfo AudioCodec}", "{MediaInfo AudioChannels}", "{Original Title}"]},
    ],
    radarr: [
        {title: "Movie", tokens: ["{Movie Title}", "{Movie CleanTitle}", "{Movie TitleThe}", "{Release Year}", "{Movie Collection}", "{TmdbId}", "{ImdbId}", "{Edition Tags}"]},
        {title: "Quality and release", tokens: ["{Quality Full}", "{Quality Title}", "{Custom Formats}", "{Release Group}", "{MediaInfo VideoCodec}", "{MediaInfo VideoDynamicRangeType}", "{MediaInfo AudioCodec}", "{MediaInfo AudioChannels}", "{Original Title}"]},
    ],
};

/** Adds a naming token to the end of a format. */
export function TokenButton({svc, label, onPick}: { svc: ArrService; label: string; onPick: (token: string) => void }) {
    return (
        <Popover placement="bottom-end">
            <PopoverTrigger>
                <Button isIconOnly size="sm" variant="light" aria-label={`Add a token to ${label}`}><Icon icon="mdi:code-braces" width="16"/></Button>
            </PopoverTrigger>
            <PopoverContent className="p-4 max-w-md items-start gap-3">
                {TOKENS[svc].map(g => (
                    <div key={g.title}>
                        <p className="text-xs text-default-500 mb-1.5">{g.title}</p>
                        <div className="flex flex-wrap gap-1.5">
                            {g.tokens.map(t => (
                                <button key={t} type="button" onClick={() => onPick(t)}
                                        className="px-2 py-1 rounded-lg bg-white/[0.07] hover:bg-primary/20 hover:text-primary font-mono text-xs transition-colors">{t}</button>
                            ))}
                        </div>
                    </div>
                ))}
            </PopoverContent>
        </Popover>
    );
}

/** The names the settings on screen would give, saved or not. */
export function NamingExamples({svc, draft}: { svc: ArrService; draft: Json }) {
    const settled = useDebounce(draft, 500);
    const {data, isFetching, isError} = useQuery({
        queryKey: [svc, "naming-examples", settled],
        queryFn: () => arrApi.namingExamples(svc, settled),
        placeholderData: keepPreviousData,
        retry: false,
    });
    const names = Object.entries(data ?? {}).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]);
    if (isError) return <p className="text-xs text-warning mb-4">The arr can't make names from this format. Check its tokens.</p>;
    if (!names.length) return null;
    return (
        <div className={`rounded-xl bg-white/[0.04] px-4 py-3 mb-4 transition-opacity ${isFetching ? "opacity-60" : ""}`}>
            <p className="text-xs font-semibold text-default-500 mb-2">What names will look like</p>
            <dl className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
                {names.map(([key, name]) => (
                    <div key={key} className="contents">
                        <dt className="text-default-500">{humanize(key.replace(/Example$/, ""))}</dt>
                        <dd className="break-all mb-1 sm:mb-0">{name}</dd>
                    </div>
                ))}
            </dl>
        </div>
    );
}
