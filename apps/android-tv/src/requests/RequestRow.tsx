// One request in the TV's Requests lists: the poster with the title, its
// state in its colour, who asked and when (or when yours arrived), and the
// reason a denied one gave. OK on that part opens the title's page. To its
// right, what may be done with it, as on the phone: Approve and Deny for a
// waiting one (people with requests.manage), Remove from list for one that
// was decided, and Take back for your own that still waits. Removing,
// taking back and denying ask first (RequestList's dialogs).
import type {Ref} from "react";
import {Image, Text, View} from "react-native";
import type {TitleRequest} from "@playarr/core";
import {colors, radius} from "@playarr/theme";
import {Button, Focusable, type FocusableHandle, focusFill, Icon} from "@playarr/ui-native";
import {type RequestDecision, requestState, requestStory, tmdbArt, useDecideRequest} from "@playarr/app-native";
import {textStyle} from "../Page";
import {useTvNav} from "../ui";

/** The poster's width; 2:3. */
const POSTER = 72;

export function RequestRow({request, manage, onDeny, onRemove, onApprove, focusRef, hasTVPreferredFocus}: {
    request: TitleRequest;
    /** Drawn for someone approving requests: who asked, with Approve and Deny. */
    manage?: boolean;
    /** Deny was pressed: ask why. */
    onDeny?: (request: TitleRequest) => void;
    /** Remove from list or Take back was pressed: ask first. */
    onRemove?: (request: TitleRequest) => void;
    /** Approve was pressed (the list moves focus on when the row leaves it). */
    onApprove?: (request: TitleRequest) => void;
    /** The row's main part, for the list to focus. */
    focusRef?: Ref<FocusableHandle>;
    hasTVPreferredFocus?: boolean;
}) {
    const nav = useTvNav();
    const decide = useDecideRequest();
    const status = requestState(request.status);
    const story = requestStory(request, manage);
    const busy = (kind: RequestDecision["kind"]) => decide.isPending && decide.variables.kind === kind;
    const title = `${request.title}${request.year ? ` (${request.year})` : ""}`;

    return (
        <View className="flex-row items-center gap-4">
            {/* No lift: the row is nearly as wide as the screen; the ring and the brighter row show focus */}
            <View className="flex-1">
                <Focusable ref={focusRef} scale={1} rounded={radius.large} look="fill" hasTVPreferredFocus={hasTVPreferredFocus} accessibilityRole="link"
                           accessibilityLabel={`${title}, ${status.text}`}
                           onPress={() => nav.tmdb(request.mediaType, request.tmdbId, request.title)}>
                    {({focused}) => (
                        <View className="flex-row items-center gap-4 p-2 rounded-large">
                            <View className="rounded-medium overflow-hidden bg-content3 items-center justify-center" style={{width: POSTER, aspectRatio: 2 / 3}}>
                                {request.poster ? <Image source={{uri: tmdbArt(request.poster)}} style={{width: "100%", height: "100%"}} resizeMode="cover"/>
                                    : <Icon icon={request.mediaType === "movie" ? "mdi:movie-outline" : "mdi:television"} size={28} color={colors.default[400]}/>}
                            </View>
                            <View className="flex-1 gap-1">
                                <Text className="font-semibold" style={[textStyle("body"), {color: focused ? focusFill.ink : colors.default[700]}]} numberOfLines={1}>
                                    {title}
                                </Text>
                                <Text style={[textStyle("meta"), {color: focused ? focusFill.ink : status.color}]}>{status.text}</Text>
                                {story ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={1}>{story}</Text> : null}
                                {request.reason ? <Text className="text-default-500" style={[textStyle("meta"), focused ? {color: focusFill.muted} : null]} numberOfLines={2}>"{request.reason}"</Text> : null}
                            </View>
                        </View>
                    )}
                </Focusable>
            </View>
            <View className="flex-row items-center gap-3">
                {manage && request.status === "pending" ? (
                    <>
                        <Button color="primary" icon="mdi:check" isLoading={busy("approve")} isDisabled={decide.isPending}
                                accessibilityLabel={`Approve ${request.title}`} onPress={() => {
                                    onApprove?.(request);
                                    decide.mutate({kind: "approve", request});
                                }}>Approve</Button>
                        <Button variant="flat" color="danger" icon="mdi:close" isDisabled={decide.isPending}
                                accessibilityLabel={`Deny ${request.title}`} onPress={() => onDeny?.(request)}>Deny</Button>
                    </>
                ) : null}
                {manage && request.status !== "pending" && request.status !== "adding" ? (
                    <Button variant="flat" icon="mdi:delete-outline" accessibilityLabel={`Remove the request for ${request.title} from the list`}
                            onPress={() => onRemove?.(request)}>Remove from list</Button>
                ) : null}
                {!manage && request.status === "pending" ? (
                    <Button variant="flat" icon="mdi:undo" accessibilityLabel={`Take back your request for ${request.title}`}
                            onPress={() => onRemove?.(request)}>Take back</Button>
                ) : null}
            </View>
        </View>
    );
}
