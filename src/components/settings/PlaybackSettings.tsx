import {Card, CardBody, Switch} from "@heroui/react";
import {useAutoSkip} from "../../hooks/usePlaybackPrefs.ts";

export default function PlaybackSettings() {
    const [autoSkipIntro, setAutoSkipIntro] = useAutoSkip("intro");
    const [autoSkipRecap, setAutoSkipRecap] = useAutoSkip("recap");

    return (
        <Card className="bg-content2">
            <CardBody className="space-y-3">
                <h3 className="text-sm font-semibold">Playback</h3>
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
    );
}
