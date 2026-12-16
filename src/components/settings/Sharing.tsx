import {useState} from "react";
import {Button, Checkbox, CheckboxGroup, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useCancelInvite, useInviteUser, useStopSharing, useUpdateShare} from "../../hooks/useUsers.ts";
import type {PlexShare, ServerInvite, ShareLibrary, SharesResponse} from "../../lib/types.ts";

const LIBRARY_ICON: Record<string, string> = {
    movie: "mdi:movie-outline",
    show: "mdi:television",
    artist: "mdi:music",
    photo: "mdi:image-outline",
};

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
    return (
        <Modal isOpen onClose={onClose} size="md" backdrop="blur">
            <ModalContent>
                <ModalHeader>{confirming ? `Stop sharing with ${name}?` : `What ${name} can see`}</ModalHeader>
                <ModalBody>
                    {confirming ? (
                        <p className="text-sm text-default-500">
                            {name} loses access to every library on your server, in Plex and here. You can invite them again later.
                        </p>
                    ) : <LibraryPicker libraries={libraries} value={ids} onChange={setIds}/>}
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
                            <Button color="primary" isDisabled={ids.length === 0} isLoading={update.isPending}
                                    onPress={() => update.mutate({id: share.id, name, libraryIds: ids}, {onSuccess: onClose})}>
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
