// One of the Server area's status sections (src/server/status.tsx), opened
// from More → Server. Without the section's permission it says so.
import {useLocalSearchParams} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {Header} from "../../src/Header";
import {Empty} from "../../src/Page";
import {SECTIONS, StatusSection} from "../../src/server/status";
import {useCan} from "../../src/session";

export default function StatusScreen() {
    const {section} = useLocalSearchParams<{ section: string }>();
    const can = useCan();
    const meta = SECTIONS.find(s => s.key === section);
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title={meta?.title ?? "Server"}/>
            {meta && can(meta.permission) ? <StatusSection section={meta.key}/> : <Empty title="You can't open this"/>}
        </SafeAreaView>
    );
}
