import type {ReactNode} from "react";
import {Text, View} from "react-native";

/** A raised surface, like the web's SettingsCard. */
export function Card({title, description, children, className = ""}: {
    title?: string; description?: string; children?: ReactNode; className?: string;
}) {
    return (
        <View className={`bg-content1 rounded-large p-4 gap-3 border border-divider ${className}`}>
            {title ? (
                <View className="gap-0.5">
                    <Text className="text-foreground text-base font-semibold">{title}</Text>
                    {description ? <Text className="text-default-500 text-xs">{description}</Text> : null}
                </View>
            ) : null}
            {children}
        </View>
    );
}
