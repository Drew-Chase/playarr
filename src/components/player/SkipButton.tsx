import {useEffect, useRef, useState} from "react";
import {Button} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import type {SkipKind, SkipSegment} from "../../lib/skipSegments.ts";
import {useAutoSkip} from "../../hooks/usePlaybackPrefs.ts";

interface SkipButtonProps {
    segments: SkipSegment[];
    currentTime: number;
    onSkip: (time: number) => void;
}

const AUTO_SKIP_DURATION = 5; // seconds

const LABELS: Record<SkipKind, string> = {
    intro: "Skip Intro",
    recap: "Skip Recap",
};

export default function SkipButton({segments, currentTime, onSkip}: SkipButtonProps) {
    const [autoSkipIntro, setAutoSkipIntro] = useAutoSkip("intro");
    const [autoSkipRecap, setAutoSkipRecap] = useAutoSkip("recap");
    const [counting, setCounting] = useState(false);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const onSkipRef = useRef(onSkip);
    onSkipRef.current = onSkip;

    const activeSegment = segments.find(
        (s) => currentTime >= s.start && currentTime < s.end
    );

    const autoSkipEnabled = activeSegment?.kind === "recap" ? autoSkipRecap : autoSkipIntro;
    const setAutoSkipEnabled = activeSegment?.kind === "recap" ? setAutoSkipRecap : setAutoSkipIntro;

    const segmentEndRef = useRef(0);
    if (activeSegment) {
        segmentEndRef.current = activeSegment.end;
    }

    const segmentKey = activeSegment
        ? `${activeSegment.kind}-${activeSegment.start}-${activeSegment.end}`
        : null;

    const toggleAutoSkip = () => {
        const next = !autoSkipEnabled;
        setAutoSkipEnabled(next);
        if (!next) {
            setCounting(false);
        }
    };

    // Start/stop countdown based on segment presence and auto-skip setting
    useEffect(() => {
        if (segmentKey && autoSkipEnabled) {
            setCounting(true);
        }
        if (!segmentKey || !autoSkipEnabled) {
            setCounting(false);
        }
    }, [segmentKey, autoSkipEnabled]);

    // Fire skip after the duration — the progress bar is pure CSS
    useEffect(() => {
        if (!counting) {
            if (timerRef.current) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
            }
            return;
        }

        timerRef.current = setTimeout(() => {
            setCounting(false);
            onSkipRef.current(segmentEndRef.current);
        }, AUTO_SKIP_DURATION * 1000);

        return () => {
            if (timerRef.current) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
            }
        };
        // segmentKey: restart the countdown when one segment runs straight into another (recap → intro)
    }, [counting, segmentKey]);

    if (!activeSegment) return null;

    return (
        <div className="absolute bottom-24 right-6 z-20 flex flex-col items-end gap-1.5">
            <div className="flex items-center gap-2">
                <Button
                    isIconOnly
                    size="sm"
                    variant="bordered"
                    className={`border-white/50 backdrop-blur-sm ${
                        autoSkipEnabled
                            ? "bg-primary/30 text-primary border-primary/50"
                            : "bg-black/70 text-white hover:bg-white/20"
                    }`}
                    onPress={toggleAutoSkip}
                >
                    <Icon icon={autoSkipEnabled ? "mdi:timer-off" : "mdi:timer"} width="18"/>
                </Button>
                <Button
                    variant="bordered"
                    className="bg-black/70 text-white border-white/50 hover:bg-white/20 backdrop-blur-sm font-medium"
                    endContent={<Icon icon="mdi:skip-next" width="20"/>}
                    onPress={() => onSkip(activeSegment.end)}
                >
                    {LABELS[activeSegment.kind]}
                </Button>
            </div>
            {counting && (
                <div key={segmentKey} className="w-full max-w-[200px] h-1.5 rounded-full bg-white/20 overflow-hidden">
                    <div
                        className="h-full bg-primary rounded-full"
                        style={{
                            width: "100%",
                            transition: `width ${AUTO_SKIP_DURATION}s linear`,
                            animation: `skip-progress ${AUTO_SKIP_DURATION}s linear forwards`,
                        }}
                    />
                </div>
            )}
        </div>
    );
}
