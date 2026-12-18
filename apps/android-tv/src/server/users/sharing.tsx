// Plex sharing on the TV, the phone's Sharing (the web's Settings sharing
// dialogs), each drawn in the Users section's place: invite someone, choose
// one person's libraries and restrictions (saved with Save), stop sharing
// with them or cancel an invite (after a confirm).
import {useMemo, useState} from "react";
import type {PlexShare, ShareLibrary, ShareRestriction, ShareRestrictions} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {
    EMPTY_RESTRICTION, RATING_SCALES, ratingLimit, ratingNote, ratingOptions, splitLabels, useInviteUser, useStopSharing, useUpdateShare, withRatingLimit,
} from "@playarr/app-native";
import {ChoiceRow, Group, Note, Row, SaveBar, SectionPage, TextRow, ToggleRow, useConfirm} from "../kit";
import {FocusTextRow, SelectBar, useLeaveGuard} from "../arr/ui";
import {useReportDirty} from "../context";

const LIBRARY_ICON: Record<string, string> = {movie: "mdi:movie-outline", show: "mdi:television"};

/** A toggle for each library; at least one must stay on. */
function Libraries({libraries, value, onChange}: { libraries: ShareLibrary[]; value: number[]; onChange: (ids: number[]) => void }) {
    return (
        <Group title="Libraries they can see">
            {libraries.map(l => (
                <ToggleRow key={l.id} label={l.title} icon={LIBRARY_ICON[l.type] ?? "mdi:folder-outline"} value={value.includes(l.id)}
                           onChange={on => onChange(on ? [...value, l.id] : value.filter(id => id !== l.id))}/>
            ))}
        </Group>
    );
}

/** One kind of library's limits: the highest rating, labels to show only, labels to hide. */
function Restriction({title, scale, value, onChange}: {
    title: string; scale: readonly string[]; value: ShareRestriction; onChange: (next: ShareRestriction) => void;
}) {
    const limit = ratingLimit(value.allowedRatings, scale);
    return (
        <Group title={title}>
            <ChoiceRow label="Highest rating allowed" value={limit ?? "custom"} detail={ratingNote(value, scale)}
                       options={ratingOptions(value, scale).map(o => ({value: o.key, label: o.label}))}
                       onChange={key => key !== "custom" && onChange(withRatingLimit(value, key, scale))}/>
            <TextRow label="Only titles labeled" value={value.allowedLabels.join(", ")} empty="Any label" webPath={false}
                     detail="Comma-separated Plex labels, like Kids" onChange={t => onChange({...value, allowedLabels: splitLabels(t)})}/>
            <TextRow label="Hide titles labeled" value={value.excludedLabels.join(", ")} empty="None" webPath={false}
                     onChange={t => onChange({...value, excludedLabels: splitLabels(t)})}/>
        </Group>
    );
}

/** What one person can see, and stopping sharing with them. Back returns to the user. */
export function SharePage({share, name, libraries, onClose}: { share: PlexShare; name: string; libraries: ShareLibrary[]; onClose: () => void }) {
    const update = useUpdateShare();
    const stop = useStopSharing();
    const confirm = useConfirm();
    const initialIds = useMemo(() => (share.allLibraries ? libraries.map(l => l.id) : share.libraryIds), [share, libraries]);
    // plex.tv may not have said; then restrictions aren't touched on save
    const known = share.restrictions !== undefined;
    const initial = useMemo<ShareRestrictions>(() => share.restrictions ?? {movies: EMPTY_RESTRICTION, television: EMPTY_RESTRICTION}, [share]);
    const [ids, setIds] = useState(initialIds);
    const [restrictions, setRestrictions] = useState<ShareRestrictions>(initial);
    const [downloads, setDownloads] = useState(share.allowDownloads ?? false);
    const dirty = JSON.stringify([...ids].sort()) !== JSON.stringify([...initialIds].sort())
        || JSON.stringify(restrictions) !== JSON.stringify(initial) || downloads !== (share.allowDownloads ?? false);
    const guard = useLeaveGuard(dirty, onClose);
    const discard = () => {
        setIds(initialIds);
        setRestrictions(initial);
        setDownloads(share.allowDownloads ?? false);
    };
    const save = () => update.mutate({
        id: share.id, name, libraryIds: ids, restrictions: known ? restrictions : undefined, allowDownloads: known ? downloads : undefined,
    }, {onSuccess: onClose});

    return (
        <SectionPage title={`What ${name} can see`} description="The libraries and limits Plex shares with them. Saved with Save."
                     footer={<SaveBar dirty={dirty} saving={update.isPending} onSave={save} onDiscard={discard}
                                      canSave={ids.length > 0} problem={ids.length === 0 ? "Choose at least one library" : undefined}/>}>
            <Group>
                {/* Focus starts here as the page opens */}
                <Row label="Libraries" value={`${ids.length} of ${libraries.length}`} chevron={false} hasTVPreferredFocus/>
            </Group>
            <Libraries libraries={libraries} value={ids} onChange={setIds}/>
            {known ? (
                <>
                    <Restriction title="Movies" scale={RATING_SCALES.movies} value={restrictions.movies}
                                 onChange={movies => setRestrictions(r => ({...r, movies}))}/>
                    <Restriction title="TV shows" scale={RATING_SCALES.television} value={restrictions.television}
                                 onChange={television => setRestrictions(r => ({...r, television}))}/>
                    <Group>
                        <ToggleRow label="Allow downloads" detail="Let them download titles in Plex apps to watch offline" value={downloads} onChange={setDownloads}/>
                    </Group>
                </>
            ) : (
                <Note>{`Plex didn't send ${name}'s restrictions, so they can't be changed here right now. Try again later, or set them in Plex.`}</Note>
            )}
            <Group>
                <Row label="Stop sharing" icon="mdi:account-remove-outline" danger detail={`${name} loses access to every library on your server`}
                     onPress={() => confirm.ask({
                         title: `Stop sharing with ${name}?`,
                         message: `${name} loses access to every library on your server, in Plex and here. You can invite them again later.`,
                         confirmLabel: "Stop sharing",
                         onConfirm: () => stop.mutate({id: share.id, name}, {onSuccess: onClose}),
                     })}/>
            </Group>
            {confirm.dialog}
            {guard}
        </SectionPage>
    );
}

/** Share the Plex server with someone by email or username. Back cancels. */
export function InvitePage({libraries, onClose}: { libraries: ShareLibrary[]; onClose: () => void }) {
    const invite = useInviteUser();
    const [invitee, setInvitee] = useState("");
    const [ids, setIds] = useState(() => libraries.map(l => l.id));
    const ready = invitee.trim() !== "" && ids.length > 0;
    const dirty = invitee.trim() !== "" || ids.length !== libraries.length;
    // No SaveBar here, so tell the hub itself: it then keeps this page through focus moves and asks before leaving.
    useReportDirty(dirty);
    const guard = useLeaveGuard(dirty, onClose);
    return (
        <SectionPage title="Invite someone" description="Plex emails them an invite to your server. Once they accept, they can sign in here too."
                     footer={(
                         <SelectBar count={ids.length} label={!invitee.trim() ? "Who to invite?" : ids.length ? `${ids.length} libraries` : "Choose at least one library"}>
                             <Button variant="flat" onPress={onClose}>Cancel</Button>
                             <Button color="primary" icon="mdi:email-fast-outline" isDisabled={!ready} isLoading={invite.isPending}
                                     onPress={() => invite.mutate({invitee: invitee.trim(), libraryIds: ids}, {onSuccess: onClose})}>Send invite</Button>
                         </SelectBar>
                     )}>
            <Group>
                <FocusTextRow label="Email or Plex username" kind="email" value={invitee} onChange={setInvitee} placeholder="sam@example.com"
                              empty="Type it" maxLength={200} hasTVPreferredFocus/>
            </Group>
            <Libraries libraries={libraries} value={ids} onChange={setIds}/>
            {guard}
        </SectionPage>
    );
}
