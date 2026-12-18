// Building blocks of the personal Settings screens: a scrolling page, rows with
// a switch or a value that opens a list to pick from, as in other apps' settings.
import {type ReactNode, useState} from "react";
import {ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, Switch, Text, View} from "react-native";
import {colors} from "@playarr/theme";
import {Icon, Sheet} from "@playarr/ui-native";

export const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

export function Screen({children, refreshing, onRefresh}: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
    return (
        <ScrollView contentContainerClassName="gap-5 pt-2 pb-12"
                    refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.primary.DEFAULT}
                                                                colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/> : undefined}>
            {children}
        </ScrollView>
    );
}

export const Loading = () => <ActivityIndicator className="py-16" color={colors.primary.DEFAULT}/>;

/** A sentence under a group of rows. */
export function Note({children}: { children: ReactNode }) {
    return <Text className="text-default-500 text-xs px-5 -mt-3">{children}</Text>;
}

/** A row with a title, a line under it and a switch. */
export function SwitchRow({title, detail, value, onChange, disabled}: {
    title: string; detail?: string; value: boolean; onChange: (on: boolean) => void; disabled?: boolean;
}) {
    return (
        <View className="flex-row items-center gap-3 px-4 py-3">
            <View className="flex-1 gap-0.5">
                <Text className="text-foreground text-sm font-medium">{title}</Text>
                {detail ? <Text className="text-default-500 text-xs">{detail}</Text> : null}
            </View>
            <Switch value={value} disabled={disabled} onValueChange={onChange} trackColor={{true: colors.primary.DEFAULT}} accessibilityLabel={title}/>
        </View>
    );
}

export interface Choice<T extends string> {
    value: T;
    label: string;
    detail?: string;
}

/** A row that shows its value and opens a list to pick another from. */
export function PickerRow<T extends string>({title, detail, value, options, onChange, disabled}: {
    title: string; detail?: string; value: T; options: Choice<T>[]; onChange: (value: T) => void; disabled?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const current = options.find(o => o.value === value);
    return (
        <>
            <Pressable onPress={() => setOpen(true)} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${title}, ${current?.label ?? value}`}
                       className={`flex-row items-center gap-3 px-4 py-3 active:bg-white/5 ${disabled ? "opacity-50" : ""}`}>
                <View className="flex-1 gap-0.5">
                    <Text className="text-foreground text-sm font-medium">{title}</Text>
                    {detail ? <Text className="text-default-500 text-xs">{detail}</Text> : null}
                </View>
                <Text className="text-default-500 text-sm max-w-[45%]" numberOfLines={1}>{current?.label ?? value}</Text>
                <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>
            </Pressable>
            {open ? (
                <Sheet isOpen onClose={() => setOpen(false)} title={title}>
                    <FlatList style={{maxHeight: 420}} data={options} keyExtractor={o => o.value} className="bg-content2 rounded-large"
                              renderItem={({item, index}) => {
                                  const on = item.value === value;
                                  return (
                                      <Pressable onPress={() => {
                                          setOpen(false);
                                          if (!on) onChange(item.value);
                                      }} accessibilityRole="radio" accessibilityState={{selected: on}}
                                                 className={`flex-row items-center gap-3 px-4 py-3 active:bg-white/5 ${index ? "border-t border-divider" : ""}`}>
                                          <View className="flex-1">
                                              <Text className={on ? "text-primary text-sm font-semibold" : "text-foreground text-sm"}>{item.label}</Text>
                                              {item.detail ? <Text className="text-default-500 text-xs">{item.detail}</Text> : null}
                                          </View>
                                          {on ? <Icon icon="mdi:check" size={20} color={colors.primary.DEFAULT}/> : null}
                                      </Pressable>
                                  );
                              }}/>
                </Sheet>
            ) : null}
        </>
    );
}
