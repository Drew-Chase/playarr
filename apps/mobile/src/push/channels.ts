// How notifications behave on this phone, set up once when the app starts:
// one Android channel per kind of push (the server's category keys are the
// channel ids), so each kind can be turned off or given another sound in
// Android's own settings, and banners for pushes that arrive while the app is
// open. iOS has no per-kind system settings; the in-app settings cover it.
import {Platform} from "react-native";
import * as Notifications from "expo-notifications";
import {PUSH_CATEGORIES, type PushCategoryKey} from "@playarr/core";
import {colors} from "@playarr/theme";

/** New things to watch get a heads-up; the rest arrive quietly in the shade with a sound. */
const HIGH: ReadonlySet<PushCategoryKey> = new Set(["new_episodes", "new_releases", "requests"]);

let ready: Promise<void> | null = null;

/** Create the channels and the foreground handler; safe to call more than once. Resolves when the channels exist. */
export function setupNotifications(): Promise<void> {
    if (ready) return ready;
    if (Platform.OS === "web") return (ready = Promise.resolve());
    Notifications.setNotificationHandler({
        handleNotification: async () => ({shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false}),
    });
    if (Platform.OS !== "android") return (ready = Promise.resolve());
    ready = (async () => {
        // Groups keep the kinds for running the server apart in Android's list.
        await Notifications.setNotificationChannelGroupAsync("you", {name: "For you"});
        await Notifications.setNotificationChannelGroupAsync("server", {name: "Running the server"});
        await Promise.all(PUSH_CATEGORIES.map(c => Notifications.setNotificationChannelAsync(c.key, {
            name: c.label,
            description: c.description,
            groupId: c.permission ? "server" : "you",
            importance: HIGH.has(c.key) ? Notifications.AndroidImportance.HIGH : Notifications.AndroidImportance.DEFAULT,
            lightColor: colors.primary.DEFAULT,
            showBadge: true,
        })));
    })().catch(err => console.warn("Could not create the notification channels", err));
    return ready;
}
