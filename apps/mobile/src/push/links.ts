// Tapping a push opens what it is about: its data.url, a playarr:// link
// (see PushData in @playarr/core), turned into one of the app's routes.
import {useEffect} from "react";
import {Platform} from "react-native";
import {type Href, useRouter} from "expo-router";
import * as Notifications from "expo-notifications";
import type {PushData} from "@playarr/core";

/** A rating key, library key or section name: nothing that could reach another route. */
const ID = /^[\w-]+$/;

/** The route for a push's playarr:// link, or null for one the app doesn't know. */
export function pushHref(url: string | undefined): Href | null {
    const m = url ? /^playarr:\/\/([^?#]*)/.exec(url) : null;
    if (!m) return null;
    const [kind, id, ...rest] = m[1].split("/").filter(Boolean);
    if (rest.length || (id !== undefined && !ID.test(id))) return null;
    if (!id) {
        if (kind === "home") return "/";
        if (kind === "requests") return "/requests";
        if (kind === "server") return "/server";
        return null;
    }
    if (kind === "item") return {pathname: "/item/[id]", params: {id}};
    if (kind === "library") return {pathname: "/library/[key]", params: {key: id}};
    if (kind === "status") return {pathname: "/status/[section]", params: {section: id}};
    return null;
}

/** Pushes already opened, so the one that started the app isn't opened again after a sign-in. */
const opened = new Set<string>();

/**
 * Open tapped pushes while signed in: the one that started the app (cold
 * start) once `ready`, and every later one. Before sign-in they wait.
 */
export function useNotificationLinks(ready: boolean) {
    const router = useRouter();
    useEffect(() => {
        if (!ready || Platform.OS === "web") return;
        const open = (response: Notifications.NotificationResponse | null) => {
            if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
            const id = response.notification.request.identifier;
            if (opened.has(id)) return;
            opened.add(id);
            const data = response.notification.request.content.data as Partial<PushData> | undefined;
            const href = pushHref(typeof data?.url === "string" ? data.url : undefined);
            if (href) router.push(href);
        };
        open(Notifications.getLastNotificationResponse());
        const sub = Notifications.addNotificationResponseReceivedListener(open);
        return () => sub.remove();
    }, [ready, router]);
}
