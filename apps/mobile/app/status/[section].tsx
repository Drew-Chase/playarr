// One section of the Server area (src/server/sections.ts), opened from More. Without the
// section's permission it says so; the server checks it again.
import {useLocalSearchParams} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {Header} from "../../src/Header";
import {Empty} from "../../src/Page";
import {useCan} from "../../src/session";
import {SERVER_SECTIONS} from "../../src/server/sections";

export default function SectionScreen() {
    const {section} = useLocalSearchParams<{ section: string }>();
    const can = useCan();
    const meta = SERVER_SECTIONS.find(s => s.key === section);
    const allowed = !!meta && (meta.permission === null || can(meta.permission));
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title={meta?.title ?? "the Server area"}/>
            {meta && allowed ? <meta.Component/> : <Empty title={meta ? "You can't open this" : "Not found"}/>}
        </SafeAreaView>
    );
}
