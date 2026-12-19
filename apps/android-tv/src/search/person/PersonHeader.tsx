// The top of a person's page, in the details pages' layout (DetailsHeader):
// the backdrop of their best-known role on the right, fading left and down;
// on the left their portrait beside what they're known for, their name, birth
// and age, counts, the start of their biography, and the buttons (Biography,
// the filmography's sort). The first button is focused when the page opens.
import {Image, Text, useWindowDimensions, View} from "react-native";
import {LinearGradient} from "expo-linear-gradient";
import {colors, radius, tv} from "@playarr/theme";
import {Button, Chip, Icon, Skeleton} from "@playarr/ui-native";
import {textStyle} from "../../Page";
import {FocusRow} from "../../tv";

/** How much of the screen's height the header takes, as DetailsHeader does. */
const HEIGHT = 0.66;
const PORTRAIT = 150;

export interface PersonAction {
    key: string;
    label: string;
    icon: string;
    onPress: () => void;
}

export function PersonHeader({name, department, facts, chips, biography, portrait, backdrop, actions, loading}: {
    name: string;
    /** "Acting", "Directing"… */
    department?: string;
    /** Born, age. */
    facts?: string[];
    chips?: { label: string; icon: string; primary?: boolean }[];
    biography?: string;
    portrait?: string;
    backdrop?: string;
    actions?: PersonAction[];
    loading?: boolean;
}) {
    const {width: screen, height: screenHeight} = useWindowDimensions();
    const height = Math.round(screenHeight * HEIGHT);
    return (
        <View style={{minHeight: height}}>
            {backdrop ? (
                <View style={{position: "absolute", right: 0, top: 0, width: Math.round(screen * 0.68), height}}>
                    <Image source={{uri: backdrop}} style={{width: "100%", height: "100%"}} resizeMode="cover"/>
                    <LinearGradient colors={[colors.background, `${colors.background}00`]} start={{x: 0, y: 0}} end={{x: 0.6, y: 0}}
                                    style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
                    <LinearGradient colors={[`${colors.background}00`, colors.background]} locations={[0.5, 1]}
                                    style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
                </View>
            ) : null}
            <View className="flex-1 flex-row items-end gap-6" style={{minHeight: height, paddingHorizontal: tv.safe.horizontal, paddingTop: tv.safe.vertical, paddingBottom: 16}}>
                <View className="bg-content2 overflow-hidden items-center justify-center"
                      style={{width: PORTRAIT, aspectRatio: 2 / 3, borderRadius: radius.large}}>
                    {loading ? <Skeleton width={PORTRAIT} height={PORTRAIT * 1.5}/>
                        : portrait ? <Image source={{uri: portrait}} style={{width: "100%", height: "100%"}} resizeMode="cover"/>
                            : <Icon icon="mdi:account" size={64} color={colors.default[400]}/>}
                </View>
                <View className="flex-1 gap-3" style={{maxWidth: 560}}>
                    {loading ? (
                        <View className="gap-3">
                            <Skeleton width={300} height={tv.text.display.lineHeight}/>
                            <Skeleton width={200} height={tv.text.meta.lineHeight}/>
                            <Skeleton width={460} height={tv.text.body.lineHeight * 3}/>
                        </View>
                    ) : (
                        <>
                            {department ? <Text className="text-primary font-semibold" style={textStyle("meta")}>{department}</Text> : null}
                            <Text className="text-foreground font-bold" style={textStyle("display")} numberOfLines={2}>{name}</Text>
                            {facts?.length ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{facts.join("  ·  ")}</Text> : null}
                            {chips?.length ? (
                                <View className="flex-row flex-wrap gap-2">
                                    {chips.map(c => <Chip key={c.label} icon={c.icon} color={c.primary ? "primary" : "default"}>{c.label}</Chip>)}
                                </View>
                            ) : null}
                            {biography ? <Text className="text-default-600" style={textStyle("body")} numberOfLines={3}>{biography}</Text> : null}
                            {actions?.length ? (
                                <FocusRow trapRight style={{flexDirection: "row", gap: 12, paddingTop: 4}}>
                                    {actions.map((a, i) => (
                                        <Button key={a.key} size="lg" icon={a.icon} color={i === 0 ? "primary" : "default"} variant={i === 0 ? "solid" : "flat"}
                                                hasTVPreferredFocus={i === 0} onPress={a.onPress}>{a.label}</Button>
                                    ))}
                                </FocusRow>
                            ) : null}
                        </>
                    )}
                </View>
            </View>
        </View>
    );
}
