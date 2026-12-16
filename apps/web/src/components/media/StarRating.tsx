import {useEffect, useState} from "react";
import {Icon} from "@iconify-icon/react";
import {Tooltip} from "@heroui/react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {plexApi} from "../../lib/plex.ts";
import type {PlexMediaItem} from "../../lib/types.ts";

const STARS = [1, 2, 3, 4, 5];

/** Plex keeps ratings 0–10; a star is two points. */
const toStars = (rating?: number) => (rating && rating > 0 ? rating / 2 : 0);

function star(value: number, n: number): string {
    if (value >= n) return "mdi:star";
    if (value >= n - 0.5) return "mdi:star-half-full";
    return "mdi:star-outline";
}

/**
 * The signed-in user's own 1–5 star rating, in halves. Hover previews, a click
 * sets it, clicking the current rating clears it. Arrow keys work too.
 */
export default function StarRating({item}: { item: PlexMediaItem }) {
    const qc = useQueryClient();
    const [value, setValue] = useState(toStars(item.userRating));
    const [hover, setHover] = useState<number | null>(null);
    useEffect(() => setValue(toStars(item.userRating)), [item.ratingKey, item.userRating]);

    const save = useMutation({
        mutationFn: (stars: number | null) => plexApi.rate(item.ratingKey, stars),
        onMutate: stars => {
            const before = value;
            setValue(stars ?? 0);
            return before;
        },
        onError: (e, _stars, before) => {
            setValue(before ?? 0);
            toast.error(`Couldn't save your rating: ${e instanceof Error ? e.message : e}`);
        },
        onSettled: () => {
            void qc.invalidateQueries({queryKey: ["plex", "metadata", item.ratingKey]});
            void qc.invalidateQueries({queryKey: ["plex", "library"]});
        },
    });

    const set = (stars: number) => save.mutate(stars === value ? null : stars);
    const shown = hover ?? value;

    return (
        <span className="flex items-center gap-1">
            <span
                role="slider"
                tabIndex={0}
                aria-label="Your rating"
                aria-valuemin={0}
                aria-valuemax={5}
                aria-valuenow={value}
                aria-valuetext={value ? `${value} stars` : "Not rated"}
                className="flex items-center rounded outline-none focus-visible:ring-2 focus-visible:ring-primary"
                onMouseLeave={() => setHover(null)}
                onKeyDown={e => {
                    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
                        e.preventDefault();
                        save.mutate(Math.min(5, value + 0.5));
                    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
                        e.preventDefault();
                        save.mutate(value <= 0.5 ? null : value - 0.5);
                    } else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
                        save.mutate(null);
                    }
                }}
            >
                {STARS.map(n => (
                    <span key={n} className="relative w-5 h-5 cursor-pointer">
                        <Icon icon={star(shown, n)} width="20" noobserver
                              className={shown >= n - 0.5 ? "text-yellow-500" : "text-default-400"}/>
                        {/* Left half sets n - ½, right half sets n */}
                        <button type="button" tabIndex={-1} aria-hidden className="absolute inset-y-0 left-0 w-1/2"
                                onMouseEnter={() => setHover(n - 0.5)} onClick={() => set(n - 0.5)}/>
                        <button type="button" tabIndex={-1} aria-hidden className="absolute inset-y-0 right-0 w-1/2"
                                onMouseEnter={() => setHover(n)} onClick={() => set(n)}/>
                    </span>
                ))}
            </span>
            <Tooltip content={value ? "Click your rating again to clear it" : "Your own rating, kept in Plex"} delay={400}>
                <span className="text-xs text-default-500 tabular-nums min-w-[3.5rem]">
                    {shown ? `${shown} / 5` : "Rate"}
                </span>
            </Tooltip>
        </span>
    );
}
