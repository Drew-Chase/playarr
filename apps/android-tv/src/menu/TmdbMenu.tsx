// The menu of a title that isn't in Plex, from TMDB (a Discover card, a
// person's credits, a watchlist entry Plex lacks, ⋮ More on its TMDB page):
// request it (Add when it skips approval) through useTmdbTitle's request,
// the same mutation and messages as the page's Request button; put it on
// the watchlist or take it off; open its page, or its Plex page once Plex
// has it; and its TMDB page on a phone, by QR code.
import {type ReactNode, useRef, useState} from "react";
import {Image, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {radius} from "@playarr/theme";
import {SidePanel} from "@playarr/ui-native";
import {REQUEST_STATUS, tmdbArt, useTmdbTitle} from "@playarr/app-native";
import {textStyle} from "../Page";
import {tvItemHref, tvTmdbHref} from "../ui/nav";
import {Busy, Group, LinkDialog, Row, Spinner} from "./parts";

export interface TmdbTarget {
    type: "movie" | "tv";
    id: number;
    title?: string;
    poster?: string | null;
}

export function TmdbMenu({target, isOpen, onClose, onPage}: { target: TmdbTarget; isOpen: boolean; onClose: () => void; onPage?: boolean }) {
    const [link, setLink] = useState(false);
    const url = `https://www.themoviedb.org/${target.type}/${target.id}`;
    return (
        <>
            {isOpen ? <Menu target={target} onPage={onPage} onClose={onClose} onLink={() => {
                onClose();
                setLink(true);
            }}/> : null}
            {link ? <LinkDialog title="Open on TMDB" url={url} onClose={() => setLink(false)}/> : null}
        </>
    );
}

/** Mounted only while open, so a row of cards doesn't fetch every title's details. */
function Menu({target, onPage, onClose, onLink}: { target: TmdbTarget; onPage?: boolean; onClose: () => void; onLink: () => void }) {
    const router = useRouter();
    const {detail, title, meta, inPlex, existing, canRequest, autoApproved, request, watchlist} = useTmdbTitle(target.type, String(target.id));
    const name = title || target.title || "";
    const poster = detail?.poster_path ?? target.poster;
    // One choice that leaves the menu per opening: a second OK while it
    // closes would push the page twice or send the request twice
    const picked = useRef(false);
    const once = (fn: () => void) => () => {
        if (picked.current) return;
        picked.current = true;
        fn();
    };
    const go = (fn: () => void) => once(() => {
        onClose();
        fn();
    });
    const ready = !!detail || !!inPlex;
    type Entry = { key: string; icon: string; title: string; detail?: string; right?: ReactNode; onPress?: () => void };
    const entries: Entry[] = !ready ? [] : [
        // In Plex already: its Plex page, where everything else is
        ...inPlex ? [{key: "plex", icon: "mdi:play-circle-outline", title: "Open in your library",
            onPress: go(() => router.push(tvItemHref({ratingKey: inPlex, title: name || undefined})))}] : [],
        ...!inPlex && existing ? [{key: "status", icon: "mdi:clock-outline", title: REQUEST_STATUS[existing.status] ?? existing.status}] : [],
        ...!inPlex && !existing && canRequest ? [{
            key: "request", icon: "mdi:plus", title: autoApproved ? "Add" : "Request",
            detail: autoApproved ? `Added to ${target.type === "movie" ? "Radarr" : "Sonarr"} at once` : "Waits for someone who approves requests",
            right: request.isPending ? <Spinner/> : null,
            onPress: once(() => request.mutate(undefined, {
                onSuccess: onClose,
                // Failed: the toast says why, and the row may be tried again
                onError: () => {
                    picked.current = false;
                },
            })),
        }] : [],
        ...watchlist.available ? [{
            key: "watchlist", icon: watchlist.onList ? "mdi:bookmark-check" : "mdi:bookmark-plus-outline",
            title: watchlist.onList ? "Remove from watchlist" : "Add to watchlist", right: watchlist.busy ? <Spinner/> : null,
            onPress: () => !watchlist.busy && watchlist.toggle(),
        }] : [],
        ...!onPage && !inPlex ? [{key: "open", icon: "mdi:information-outline", title: "Open details",
            onPress: go(() => router.push(tvTmdbHref(target.type, target.id, name || undefined)))}] : [],
        {key: "tmdb", icon: "mdi:qrcode", title: "Open on TMDB", detail: "On your phone, by QR code", onPress: once(onLink)},
    ];
    return (
        <SidePanel isOpen onClose={onClose}>
            <View className="flex-row items-center gap-3 px-3 pb-1">
                <View className="overflow-hidden bg-content2" style={{width: 56, aspectRatio: 2 / 3, borderRadius: radius.small}}>
                    {poster ? <Image source={{uri: tmdbArt(poster)}} style={{width: "100%", height: "100%"}}/> : null}
                </View>
                <View className="flex-1">
                    <Text className="text-foreground font-semibold" style={textStyle("h2")} numberOfLines={2}>{name}</Text>
                    {meta.length ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{meta.join(" · ")}</Text> : null}
                </View>
            </View>
            <Group title={target.type === "movie" ? "Movie" : "Show"}/>
            {!ready ? <Busy/> : null}
            {entries.map((e, i) => <Row key={e.key} icon={e.icon} title={e.title} detail={e.detail} right={e.right} onPress={e.onPress} hasTVPreferredFocus={i === 0}/>)}
        </SidePanel>
    );
}
