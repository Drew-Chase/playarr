import {useRef, useState} from "react";
import {Button, Checkbox, CheckboxGroup, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Switch, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useCancelInvite, useInviteUser, useStopSharing, useUpdateShare} from "../../hooks/useUsers.ts";
import type {PlexShare, ServerInvite, ShareLibrary, ShareRestriction, ShareRestrictions, SharesResponse} from "../../lib/types.ts";

const LIBRARY_ICON: Record<string, string> = {
    movie: "mdi:movie-outline",
    show: "mdi:television",
};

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

function RestrictionFields({title, icon, scale, value, onChange}: {
    title: string;
    icon: string;
    scale: readonly string[];
    value: ShareRestriction;
    onChange: (next: ShareRestriction) => void;
}) {
    const limit = ratingLimit(value.allowedRatings, scale);
    // Labels are edited as text and read back when the field is left.
    const [allowText, setAllowText] = useState(value.allowedLabels.join(", "));
    const [excludeText, setExcludeText] = useState(value.excludedLabels.join(", "));
    const options = [
        {key: "", label: "No limit"},
        // Read as the highest rating allowed: "PG-13 and below" includes PG-13
        ...scale.map((r, i) => ({key: r, label: i === 0 ? `${r} only` : `${r} and below`})),
        ...(limit === null ? [{key: "custom", label: `Only ${value.allowedRatings.join(", ")}`}] : []),
    ];
    return (
        <section className="flex flex-col gap-3">
            <h4 className="flex items-center gap-2 text-sm font-semibold">
                <Icon icon={icon} width="16" className="text-default-500"/>{title}
            </h4>
            <Select size="sm" label="Highest rating allowed" labelPlacement="outside" selectedKeys={[limit ?? "custom"]} disallowEmptySelection
                    onSelectionChange={keys => {
                        const key = String([...keys][0] ?? "");
                        if (key === "custom") return;
                        onChange({...value, allowedRatings: key ? scale.slice(0, scale.indexOf(key) + 1) : []});
                    }}
                    description={value.excludedRatings.length ? `Never ${value.excludedRatings.join(", ")}, as set in Plex` : limit ? `Allows ${scale.slice(0, scale.indexOf(limit) + 1).join(", ")}. Titles without a rating are hidden.` : "Titles without a rating are hidden once there is a limit"}>
                {options.map(o => <SelectItem key={o.key}>{o.label}</SelectItem>)}
            </Select>
            <Input size="sm" label="Only titles labeled" labelPlacement="outside" placeholder="Any label" value={allowText}
                   onValueChange={setAllowText} onBlur={() => onChange({...value, allowedLabels: splitLabels(allowText)})}
                   description="Comma-separated Plex labels, like Kids"/>
            <Input size="sm" label="Hide titles labeled" labelPlacement="outside" placeholder="None" value={excludeText}
                   onValueChange={setExcludeText} onBlur={() => onChange({...value, excludedLabels: splitLabels(excludeText)})}/>
        </section>
    );
}

function LibraryPicker({libraries, value, onChange}: { libraries: ShareLibrary[]; value: number[]; onChange: (ids: number[]) => void }) {
    return (
        <CheckboxGroup label="Libraries they can see" size="sm" value={value.map(String)} onValueChange={v => onChange(v.map(Number))}
                       isInvalid={value.length === 0} errorMessage="Choose at least one library"
                       classNames={{label: "text-sm text-foreground", wrapper: "gap-2.5 max-h-72 overflow-y-auto p-1 pb-2"}}>
            {libraries.map(l => (
                <Checkbox key={l.id} value={String(l.id)}>
                    <span className="flex items-center gap-2 text-sm">
                        <Icon icon={LIBRARY_ICON[l.type] ?? "mdi:folder-outline"} width="16" className="text-default-500" aria-hidden/>
                        {l.title}
                    </span>
                </Checkbox>
            ))}
        </CheckboxGroup>
    );
}

/** Share the Plex server with someone by email or username. */
export function InviteModal({libraries, onClose}: { libraries: ShareLibrary[]; onClose: () => void }) {
    const invite = useInviteUser();
    const [invitee, setInvitee] = useState("");
    const [ids, setIds] = useState(() => libraries.map(l => l.id));
    const ready = invitee.trim() !== "" && ids.length > 0;
    const send = () => ready && invite.mutate({invitee: invitee.trim(), libraryIds: ids}, {onSuccess: onClose});
    return (
        <Modal isOpen onClose={onClose} size="md" backdrop="blur">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    Invite someone
                    <span className="text-sm font-normal text-default-500">
                        Plex emails them an invite to your server. Once they accept, they can sign in here too.
                    </span>
                </ModalHeader>
                <ModalBody className="gap-5">
                    <Input id="invitee" label="Email or Plex username" labelPlacement="outside" placeholder="sam@example.com" value={invitee}
                           onValueChange={setInvitee} maxLength={200} autoFocus autoComplete="off" onKeyDown={e => e.key === "Enter" && send()}/>
                    <LibraryPicker libraries={libraries} value={ids} onChange={setIds}/>
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isDisabled={!ready} isLoading={invite.isPending} onPress={send}>Send invite</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/** The libraries one person can see, and the way to stop sharing with them. */
export function ShareModal({share, name, libraries, onClose}: { share: PlexShare; name: string; libraries: ShareLibrary[]; onClose: () => void }) {
    const update = useUpdateShare();
    const stop = useStopSharing();
    const [ids, setIds] = useState(() => share.allLibraries ? libraries.map(l => l.id) : share.libraryIds);
    const [confirming, setConfirming] = useState(false);
    // plex.tv may not have said; then restrictions aren't touched on save.
    const known = share.restrictions !== undefined;
    const [restrictions, setRestrictions] = useState<ShareRestrictions>(() => share.restrictions ?? {movies: EMPTY, television: EMPTY});
    const [downloads, setDownloads] = useState(share.allowDownloads ?? false);
    const [tab, setTab] = useState("libraries");
    const save = () => {
        // Labels typed but not yet left still count.
        (document.activeElement as HTMLElement | null)?.blur();
        setTimeout(() => update.mutate({
            id: share.id, name, libraryIds: ids,
            restrictions: known ? restrictionsRef.current : undefined,
            allowDownloads: known ? downloads : undefined,
        }, {onSuccess: onClose}));
    };
    const restrictionsRef = useRef(restrictions);
    restrictionsRef.current = restrictions;
    return (
        <Modal isOpen onClose={onClose} size="md" backdrop="blur">
            <ModalContent>
                <ModalHeader>{confirming ? `Stop sharing with ${name}?` : `What ${name} can see`}</ModalHeader>
                <ModalBody>
                    {confirming ? (
                        <p className="text-sm text-default-500">
                            {name} loses access to every library on your server, in Plex and here. You can invite them again later.
                        </p>
                    ) : (
                        <Tabs size="sm" selectedKey={tab} onSelectionChange={k => setTab(String(k))} aria-label="Sharing settings">
                            <Tab key="libraries" title="Libraries">
                                <LibraryPicker libraries={libraries} value={ids} onChange={setIds}/>
                            </Tab>
                            <Tab key="restrictions" title="Restrictions">
                                {known ? (
                                    <div className="flex flex-col gap-6 max-h-[55vh] overflow-y-auto pr-1 pb-1">
                                        <RestrictionFields title="Movies" icon="mdi:movie-outline" scale={RATING_SCALES.movies}
                                                           value={restrictions.movies} onChange={movies => setRestrictions(r => ({...r, movies}))}/>
                                        <RestrictionFields title="TV shows" icon="mdi:television" scale={RATING_SCALES.television}
                                                           value={restrictions.television} onChange={television => setRestrictions(r => ({...r, television}))}/>
                                        <div className="flex items-center justify-between gap-4">
                                            <div>
                                                <p className="text-sm font-medium">Allow downloads</p>
                                                <p className="text-xs text-default-500">Let them download titles in Plex apps to watch offline</p>
                                            </div>
                                            <Switch size="sm" aria-label="Allow downloads" isSelected={downloads} onValueChange={setDownloads}/>
                                        </div>
                                    </div>
                                ) : (
                                    <p className="text-sm text-default-500">Plex didn't send {name}'s restrictions, so they can't be changed here right now. Try again later, or set them in Plex.</p>
                                )}
                            </Tab>
                        </Tabs>
                    )}
                </ModalBody>
                {confirming ? (
                    <ModalFooter>
                        <Button variant="light" onPress={() => setConfirming(false)}>Keep sharing</Button>
                        <Button color="danger" isLoading={stop.isPending} onPress={() => stop.mutate({id: share.id, name}, {onSuccess: onClose})}>
                            Stop sharing
                        </Button>
                    </ModalFooter>
                ) : (
                    <ModalFooter className="justify-between">
                        <Button variant="light" color="danger" onPress={() => setConfirming(true)}>Stop sharing</Button>
                        <div className="flex gap-2">
                            <Button variant="light" onPress={onClose}>Cancel</Button>
                            <Button color="primary" isDisabled={ids.length === 0} isLoading={update.isPending} onPress={save}>
                                Save
                            </Button>
                        </div>
                    </ModalFooter>
                )}
            </ModalContent>
        </Modal>
    );
}

function InviteRow({invite}: { invite: ServerInvite }) {
    const cancel = useCancelInvite();
    const name = invite.username || invite.email || "Someone";
    return (
        <li className="flex items-center gap-3 px-4 py-2.5">
            <span className="w-8 h-8 shrink-0 rounded-full bg-content3 flex items-center justify-center text-default-500">
                <Icon icon="mdi:email-outline" width="16"/>
            </span>
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">{name}</p>
                <p className="text-xs text-default-500 truncate">
                    {invite.createdAt
                        ? `Invited ${new Date(invite.createdAt * 1000).toLocaleDateString(undefined, {month: "short", day: "numeric", year: "numeric"})}`
                        : "Invited"}
                    {invite.email && invite.email !== name && ` · ${invite.email}`}
                </p>
            </div>
            <Button size="sm" variant="light" color="danger" isLoading={cancel.isPending} onPress={() => cancel.mutate({id: invite.id, name})}>
                Cancel invite
            </Button>
        </li>
    );
}

/** Invites nobody has answered yet. */
export function PendingInvites({shares}: { shares?: SharesResponse }) {
    if (!shares?.invites.length) return null;
    return (
        <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Waiting for an answer</h3>
            <ul className="rounded-large bg-content1/60 ring-1 ring-white/5 divide-y divide-white/5">
                {shares.invites.map(i => <InviteRow key={i.id} invite={i}/>)}
            </ul>
        </section>
    );
}
