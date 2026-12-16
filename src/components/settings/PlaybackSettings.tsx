import {Card, CardBody, Switch} from "@heroui/react";
import {SubtitleText} from "../player/SubtitleOverlay.tsx";
import SubtitleStyleForm from "../player/SubtitleStyleForm.tsx";
import {useSubtitleStyle} from "../../lib/subtitles.ts";
import {useAutoSkip} from "../../hooks/usePlaybackPrefs.ts";

export default function PlaybackSettings() {
    const [autoSkipIntro, setAutoSkipIntro] = useAutoSkip("intro");
    const [autoSkipRecap, setAutoSkipRecap] = useAutoSkip("recap");

    const [style] = useSubtitleStyle();

    return (
        <div className="space-y-4">
        <Card className="bg-content2">
            <CardBody className="space-y-3">
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <p className="text-sm">Auto-skip intro</p>
                        <p className="text-xs text-default-500">Skip intros automatically after a 5 second countdown</p>
                    </div>
                    <Switch
                        size="sm"
                        aria-label="Auto-skip intro"
                        isSelected={autoSkipIntro}
                        onValueChange={setAutoSkipIntro}
                    />
                </div>
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <p className="text-sm">Auto-skip recap</p>
                        <p className="text-xs text-default-500">Skip "Previously on…" recaps automatically after a 5 second countdown</p>
                    </div>
                    <Switch
                        size="sm"
                        aria-label="Auto-skip recap"
                        isSelected={autoSkipRecap}
                        onValueChange={setAutoSkipRecap}
                    />
                </div>
            </CardBody>
        </Card>
        <Card className="bg-content2">
            <CardBody className="space-y-4">
                <div>
                    <p className="text-sm">Subtitles</p>
                    <p className="text-xs text-default-500">Text subtitles use this style right away. Picture subtitles and styled ones (ASS) keep their own look and only change size.</p>
                </div>
                <div className={`relative rounded-lg overflow-hidden aspect-[21/9] flex justify-center p-4 bg-gradient-to-br from-sky-900 via-slate-700 to-amber-800 ${
                    style.position === "top" ? "items-start" : "items-end"} ${style.position === "raised" ? "pb-12" : ""}`}>
                    <SubtitleText text={"This is how your subtitles look.\n<i>They can be in italics, too.</i>"} style={style} unit="1.15rem"/>
                </div>
                <SubtitleStyleForm/>
            </CardBody>
        </Card>
        </div>
    );
}
