import {useState} from "react";
import {Text, TextInput, type TextInputProps, View} from "react-native";
import {colors, radius, tvFocus} from "@playarr/theme";

export interface InputProps extends Omit<TextInputProps, "style"> {
    label?: string;
    description?: string;
    error?: string;
}

/** A filled text field with its label above, like HeroUI's Input. */
export function Input({label, description, error, onFocus, onBlur, ...props}: InputProps) {
    const [focused, setFocused] = useState(false);
    return (
        <View className="gap-1.5">
            {label ? <Text className="text-default-600 text-xs font-medium">{label}</Text> : null}
            <TextInput
                {...props}
                placeholderTextColor={colors.default[400]}
                selectionColor={colors.primary.DEFAULT}
                onFocus={e => {
                    setFocused(true);
                    onFocus?.(e);
                }}
                onBlur={e => {
                    setFocused(false);
                    onBlur?.(e);
                }}
                className={`bg-default-100 text-foreground text-sm px-3 ${props.multiline ? "py-2.5" : "h-11"}`}
                style={{
                    // A multiline field is HeroUI's Textarea: it starts at four lines and grows
                    ...(props.multiline ? {minHeight: 104, textAlignVertical: "top" as const} : {}),
                    borderRadius: radius.medium,
                    borderWidth: 2,
                    borderColor: error ? colors.danger.DEFAULT : focused ? tvFocus.ringColor : "transparent",
                }}
            />
            {error ? <Text className="text-danger text-xs">{error}</Text>
                : description ? <Text className="text-default-500 text-xs">{description}</Text> : null}
        </View>
    );
}
