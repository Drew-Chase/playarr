// Subscribe, the web's SubscribeModal on a TV: the private calendar link as
// a QR code to scan with a phone, which opens it there to add to Google
// Calendar, Apple Calendar or Outlook (a TV has no calendar app to hand it
// to). The link can be replaced (the old one stops working) or turned off;
// both ask first, with Cancel focused.
import {useState} from "react";
import {ActivityIndicator, Text, View} from "react-native";
import {useCalendarFeed} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Dialog, QrCode, toast} from "@playarr/ui-native";
import {useCalendarLink} from "@playarr/app-native";
import {textStyle} from "../Page";
import {ConfirmDialog, type ConfirmOptions} from "../server/kit";

const when = (t: number) => new Date(t * 1000).toLocaleString(undefined, {month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"});

export function SubscribeDialog({onClose}: { onClose: () => void }) {
    const {link, isLoading, create, remove} = useCalendarLink();
    const {data: feed, error} = useCalendarFeed(true);
    const [confirm, setConfirm] = useState<ConfirmOptions | null>(null);
    const actions = link ? [
        {
            label: "New link", icon: "mdi:refresh", isLoading: create.isPending, onPress: () => setConfirm({
                title: "Make a new link?", message: "The current link will stop working. Calendars subscribed to it need the new one.",
                confirmLabel: "Make a new link", danger: false,
                onConfirm: () => create.mutate(undefined, {onSuccess: () => toast.success("New link made; the old one no longer works")}),
            }),
        },
        {
            label: "Turn off", icon: "mdi:link-off", isLoading: remove.isPending, onPress: () => setConfirm({
                title: "Turn the link off?", message: "The link will stop working and calendars subscribed to it stop updating.",
                confirmLabel: "Turn it off", onConfirm: () => remove.mutate(),
            }),
        },
        {label: "Done", onPress: onClose, primary: true, focusFirst: true},
    ] : [
        {label: "Cancel", onPress: onClose},
        {label: "Make my link", icon: "mdi:link-plus", onPress: () => create.mutate(), primary: true, isLoading: create.isPending || isLoading},
    ];
    return (
        <>
            {/* Hidden while a confirm is up, so Back closes only the confirm and Cancel takes focus */}
            <Dialog isOpen={!confirm} onClose={onClose} title="Subscribe to this calendar"
                    message={link ? undefined : "See upcoming episodes and movie releases in Google Calendar, Apple Calendar, Outlook or any app that takes an iCal link. Playarr makes a private link for you; anyone with it can see the calendar, so keep it to yourself."}
                    actions={actions}>
                {isLoading ? <ActivityIndicator color={colors.primary.DEFAULT}/>
                    : error ? <Text className="text-warning" style={textStyle("body")}>{(error as Error).message}</Text>
                        : link ? (
                            <View className="flex-row items-center gap-5">
                                <View style={{padding: 6, borderRadius: 12, backgroundColor: colors.content2}}>
                                    <QrCode value={link} size={156} accessibilityLabel="The calendar link as a QR code"/>
                                </View>
                                <View className="flex-1 gap-2">
                                    <Text className="text-foreground font-semibold" style={textStyle("body")}>Scan with your phone's camera</Text>
                                    <Text className="text-default-500" style={textStyle("meta")}>
                                        It opens the link on your phone, to add to your calendar app. It covers the last 2 weeks and the next 3 months.
                                    </Text>
                                    {feed ? (
                                        <Text className="text-default-500" style={textStyle("meta")}>
                                            {`Made ${when(feed.created_at)}. ${feed.last_used_at ? `Last read ${when(feed.last_used_at)}.` : "No calendar app has read it yet."}`}
                                        </Text>
                                    ) : null}
                                    <Text className="text-default-400" style={textStyle("meta")} numberOfLines={2}>{link}</Text>
                                </View>
                            </View>
                        ) : null}
            </Dialog>
            <ConfirmDialog options={confirm} onClose={() => setConfirm(null)} busy={create.isPending || remove.isPending}/>
        </>
    );
}
