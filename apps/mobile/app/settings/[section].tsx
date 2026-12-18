// One section of Settings (src/settings/sections.ts), opened from More. Without the
// section's permission it says so; the server checks it again.
import {useLocalSearchParams} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {Header} from "../../src/Header";
import {Empty} from "../../src/Page";
import {useCan} from "../../src/session";
import {SETTINGS_SECTIONS} from "../../src/settings/sections";

export default function SectionScreen() {
    const {section} = useLocalSearchParams<{ section: string }>();
    const can = useCan();
    const meta = SETTINGS_SECTIONS.find(s => s.key === section);
    const allowed = !!meta && (meta.permission === null || can(meta.permission));
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title={meta?.title ?? "Settings"}/>
            {meta && allowed ? <meta.Component/> : <Empty title={meta ? "You can't open this" : "Not found"}/>}
        </SafeAreaView>
    );
}
