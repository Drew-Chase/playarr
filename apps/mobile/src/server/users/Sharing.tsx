// Plex sharing, as on the web's Settings sharing dialogs: invite someone,
// choose the libraries and restrictions of one person, cancel an invite.
import {useRef, useState} from "react";
import {Text, View} from "react-native";
import type {PlexShare, ServerInvite, ShareLibrary, ShareRestriction, ShareRestrictions, SharesResponse} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, Sheet, Tabs} from "@playarr/ui-native";
import {Divided, Line, Section} from "../ui";
import {Body, Check, Choices, Toggle} from "./kit";
import {confirm} from "./confirm";
import {useCancelInvite, useInviteUser, useStopSharing, useUpdateShare} from "@playarr/app-native";

const LIBRARY_ICON: Record<string, string> = {movie: "mdi:movie-outline", show: "mdi:television"};

/** US content ratings from youngest to oldest; a limit allows everything up to it. */
const RATING_SCALES = {
    movies: ["G", "PG", "PG-13", "R", "NC-17"],
    television: ["TV-Y", "TV-Y7", "TV-G", "TV-PG", "TV-14", "TV-MA"],
} as const;

const EMPTY: ShareRestriction = {allowedLabels: [], excludedLabels: [], allowedRatings: [], excludedRatings: []};

/** The highest rating an allowed list stops at, "" for none, or null when it isn't one of the scale's prefixes. */
function ratingLimit(allowed: string[], scale: readonly string[]): string | null {
    if (allowed.length === 0) return "";
    const top = scale[allowed.length - 1];
    return allowed.every((r, i) => r === scale[i]) ? top : null;
}

const splitLabels = (text: string) => [...new Set(text.split(",").map(t => t.trim()).filter(Boolean))];

function LibraryPicker({libraries, value, onChange}: { libraries: ShareLibrary[]; value: number[]; onChange: (ids: number[]) => void }) {
    return (
        <View>
            <Text className="text-foreground text-sm font-medium">Libraries they can see</Text>
            {libraries.map(l => (
                <Check key={l.id} label={l.title} icon={LIBRARY_ICON[l.type] ?? "mdi:folder-outline"} on={value.includes(l.id)}
                       onChange={on => onChange(on ? [...value, l.id] : value.filter(id => id !== l.id))}/>
            ))}
            {value.length === 0 ? <Text className="text-danger text-xs">Choose at least one library</Text> : null}
        </View>
    );
}

function RestrictionFields({title, icon, scale, value, onChange, labels}: {
    title: string; icon: string; scale: readonly string[]; value: ShareRestriction;
    onChange: (next: ShareRestriction) => void;
    /** Typed label text is kept by the parent so saving picks up what was not left yet. */
    labels: { allow: string; exclude: string; set: (allow: string, exclude: string) => void };
}) {
    const limit = ratingLimit(value.allowedRatings, scale);
    const options = [
        {key: "", label: "No limit"},
        ...scale.map((r, i) => ({key: r, label: i === 0 ? `${r} only` : `${r} and below`})),
        ...(limit === null ? [{key: "custom", label: `Only ${value.allowedRatings.join(", ")}`}] : []),
    ];
    return (
        <View className="gap-3">
            <View className="flex-row items-center gap-2">
                <Icon icon={icon} size={16} color={colors.default[500]}/>
                <Text className="text-foreground text-sm font-semibold">{title}</Text>
            </View>
            <View className="gap-1.5">
                <Text className="text-default-600 text-xs font-medium">Highest rating allowed</Text>
                <Choices options={options} value={limit ?? "custom"}
                         onChange={key => key !== "custom" && onChange({...value, allowedRatings: key ? scale.slice(0, scale.indexOf(key) + 1) : []})}/>
                <Text className="text-default-500 text-xs">
                    {value.excludedRatings.length ? `Never ${value.excludedRatings.join(", ")}, as set in Plex`
                        : limit ? "Titles without a rating are hidden." : "Titles without a rating are hidden once there is a limit"}
                </Text>
            </View>
            <Input label="Only titles labeled" placeholder="Any label" value={labels.allow} autoCapitalize="none"
                   onChangeText={t => labels.set(t, labels.exclude)} description="Comma-separated Plex labels, like Kids"/>
            <Input label="Hide titles labeled" placeholder="None" value={labels.exclude} autoCapitalize="none"
                   onChangeText={t => labels.set(labels.allow, t)}/>
        </View>
    );
}

/** Share the Plex server with someone by email or username. */
export function InviteSheet({libraries, onClose}: { libraries: ShareLibrary[]; onClose: () => void }) {
    const invite = useInviteUser();
    const [invitee, setInvitee] = useState("");
    const [ids, setIds] = useState(() => libraries.map(l => l.id));
    const ready = invitee.trim() !== "" && ids.length > 0;
    return (
        <Sheet isOpen onClose={onClose} title="Invite someone"
               actions={<>
                   <Button variant="light" onPress={onClose}>Cancel</Button>
                   <Button color="primary" isDisabled={!ready} isLoading={invite.isPending}
                           onPress={() => invite.mutate({invitee: invitee.trim(), libraryIds: ids}, {onSuccess: onClose})}>Send invite</Button>
               </>}>
            <Body>
                <Text className="text-default-500 text-sm">Plex emails them an invite to your server. Once they accept, they can sign in here too.</Text>
                <Input label="Email or Plex username" placeholder="sam@example.com" value={invitee} onChangeText={setInvitee}
                       maxLength={200} autoCapitalize="none" autoCorrect={false} keyboardType="email-address"/>
                <LibraryPicker libraries={libraries} value={ids} onChange={setIds}/>
            </Body>
        </Sheet>
    );
}

/** The libraries and restrictions of one person, and the way to stop sharing with them. */
export function ShareSheet({share, name, libraries, onClose}: { share: PlexShare; name: string; libraries: ShareLibrary[]; onClose: () => void }) {
    const update = useUpdateShare();
    const stop = useStopSharing();
    const [ids, setIds] = useState(() => share.allLibraries ? libraries.map(l => l.id) : share.libraryIds);
    // plex.tv may not have said; then restrictions aren't touched on save.
    const known = share.restrictions !== undefined;
    const [restrictions, setRestrictions] = useState<ShareRestrictions>(() => share.restrictions ?? {movies: EMPTY, television: EMPTY});
    const [text, setText] = useState(() => ({
        movies: [restrictions.movies.allowedLabels.join(", "), restrictions.movies.excludedLabels.join(", ")] as [string, string],
        television: [restrictions.television.allowedLabels.join(", "), restrictions.television.excludedLabels.join(", ")] as [string, string],
    }));
    const [downloads, setDownloads] = useState(share.allowDownloads ?? false);
    const [tab, setTab] = useState("libraries");
    const latest = useRef({restrictions, text});
    latest.current = {restrictions, text};
    const save = () => {
        // Labels are typed as text and read back here
        const {restrictions: r, text: t} = latest.current;
        const merged: ShareRestrictions = {
            movies: {...r.movies, allowedLabels: splitLabels(t.movies[0]), excludedLabels: splitLabels(t.movies[1])},
            television: {...r.television, allowedLabels: splitLabels(t.television[0]), excludedLabels: splitLabels(t.television[1])},
        };
        update.mutate({id: share.id, name, libraryIds: ids, restrictions: known ? merged : undefined, allowDownloads: known ? downloads : undefined},
            {onSuccess: onClose});
    };
    return (
        <Sheet isOpen onClose={onClose} title={`What ${name} can see`}
               actions={<>
                   <Button variant="light" color="danger" isLoading={stop.isPending}
                           onPress={() => confirm(`Stop sharing with ${name}?`,
                               `${name} loses access to every library on your server, in Plex and here. You can invite them again later.`, "Stop sharing",
                               () => stop.mutate({id: share.id, name}, {onSuccess: onClose}))}>Stop sharing</Button>
                   <Button color="primary" isDisabled={ids.length === 0} isLoading={update.isPending} onPress={save}>Save</Button>
               </>}>
            <Tabs tabs={[{key: "libraries", title: "Libraries"}, {key: "restrictions", title: "Restrictions"}]} selected={tab} onChange={setTab}/>
            <Body>
                {tab === "libraries" ? <LibraryPicker libraries={libraries} value={ids} onChange={setIds}/> : known ? (
                    <>
                        <RestrictionFields title="Movies" icon="mdi:movie-outline" scale={RATING_SCALES.movies} value={restrictions.movies}
                                           onChange={movies => setRestrictions(r => ({...r, movies}))}
                                           labels={{allow: text.movies[0], exclude: text.movies[1], set: (a, e) => setText(t => ({...t, movies: [a, e]}))}}/>
                        <RestrictionFields title="TV shows" icon="mdi:television" scale={RATING_SCALES.television} value={restrictions.television}
                                           onChange={television => setRestrictions(r => ({...r, television}))}
                                           labels={{allow: text.television[0], exclude: text.television[1], set: (a, e) => setText(t => ({...t, television: [a, e]}))}}/>
                        <View className="flex-row items-center gap-4">
                            <View className="flex-1">
                                <Text className="text-foreground text-sm font-medium">Allow downloads</Text>
                                <Text className="text-default-500 text-xs">Let them download titles in Plex apps to watch offline</Text>
                            </View>
                            <Toggle value={downloads} onChange={setDownloads}/>
                        </View>
                    </>
                ) : (
                    <Text className="text-default-500 text-sm">Plex didn't send {name}'s restrictions, so they can't be changed here right now. Try again later, or set them in Plex.</Text>
                )}
            </Body>
        </Sheet>
    );
}

function InviteLine({invite}: { invite: ServerInvite }) {
    const cancel = useCancelInvite();
    const name = invite.username || invite.email || "Someone";
    const date = invite.createdAt ? new Date(invite.createdAt * 1000).toLocaleDateString(undefined, {month: "short", day: "numeric", year: "numeric"}) : null;
    return (
        <Line title={name} detail={[date ? `Invited ${date}` : "Invited", invite.email && invite.email !== name ? invite.email : null].filter(Boolean).join(" · ")}
              right={<Button size="sm" variant="light" color="danger" isLoading={cancel.isPending}
                             onPress={() => confirm(`Cancel the invite to ${name}?`, "They won't be able to accept it. You can invite them again later.", "Cancel invite",
                                 () => cancel.mutate({id: invite.id, name}))}>Cancel</Button>}/>
    );
}

/** Invites nobody has answered yet. */
export function PendingInvites({shares}: { shares?: SharesResponse }) {
    if (!shares?.invites.length) return null;
    return (
        <Section title="Waiting for an answer">
            <Divided>{shares.invites.map(i => <InviteLine key={i.id} invite={i}/>)}</Divided>
        </Section>
    );
}
