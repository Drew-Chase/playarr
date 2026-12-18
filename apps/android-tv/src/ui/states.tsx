// Loading and failure on a TV page: a spinner in the middle, or what went
// wrong with Try again (focused, so OK retries at once). The empty state is
// Page's Empty.
import {ActivityIndicator, View} from "react-native";
import {colors} from "@playarr/theme";
import {Button} from "@playarr/ui-native";
import {Empty} from "../Page";

export function Loading() {
    return (
        <View className="flex-1 items-center justify-center py-16">
            <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
        </View>
    );
}

export function Failed({title = "Something went wrong", error, onRetry}: { title?: string; error?: unknown; onRetry?: () => void }) {
    return (
        <Empty icon="mdi:alert-circle-outline" title={title} text={error instanceof Error ? error.message : undefined}>
            {onRetry ? <Button color="primary" icon="mdi:refresh" hasTVPreferredFocus onPress={onRetry}>Try again</Button> : null}
        </Empty>
    );
}
