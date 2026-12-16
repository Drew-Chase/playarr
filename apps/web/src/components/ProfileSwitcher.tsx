import {useState} from "react";
import {Button, InputOtp, Modal, ModalBody, ModalContent, ModalHeader, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQuery} from "@tanstack/react-query";
import {plexApi} from "../lib/plex.ts";
import {useAuth} from "../providers/AuthProvider.tsx";
import type {HomeProfile} from "../lib/types.ts";

/** Members of the Plex Home the signed-in user can switch to; empty when there is nobody else. */
export function useProfiles() {
    const {user, isGuest} = useAuth();
    const query = useQuery({
        queryKey: ["auth", "profiles", user?.id],
        queryFn: plexApi.getProfiles,
        enabled: !!user && !isGuest,
        staleTime: 10 * 60_000,
    });
    return {...query, canSwitch: (query.data?.length ?? 0) > 1};
}

function Avatar({profile, size}: { profile: HomeProfile; size: string }) {
    return profile.thumb
        ? <img src={profile.thumb} alt="" referrerPolicy="no-referrer" className={`${size} rounded-full object-cover`}/>
        : (
            <span className={`${size} rounded-full bg-content3 flex items-center justify-center text-3xl font-semibold text-default-500`}>
                {profile.title.slice(0, 1).toUpperCase()}
            </span>
        );
}

/** Plex Home's user picker: choose who is watching, entering a PIN where one is set. */
export default function ProfileSwitcher({isOpen, onClose}: { isOpen: boolean; onClose: () => void }) {
    const {data: profiles = []} = useProfiles();
    const [chosen, setChosen] = useState<HomeProfile | null>(null);
    const [pin, setPin] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const reset = () => {
        setChosen(null);
        setPin("");
        setError("");
    };
    const close = () => {
        if (busy) return;
        reset();
        onClose();
    };
    const switchTo = async (profile: HomeProfile, code?: string) => {
        setBusy(true);
        setError("");
        try {
            await plexApi.switchProfile(profile.id, code);
            // Everything on screen belongs to the previous person: start over,
            // out of any watch party they were in.
            sessionStorage.removeItem("watchPartyRoomId");
            window.location.assign("/");
        } catch (e) {
            setError(e instanceof Error ? e.message.replace(/^[a-z ]+: /, "") : "Couldn't switch profile");
            setPin("");
            setBusy(false);
        }
    };
    const pick = (profile: HomeProfile) => {
        if (profile.current) return close();
        setChosen(profile);
        setError("");
        if (!profile.protected) void switchTo(profile);
    };
    const askPin = !!chosen?.protected;

    return (
        <Modal isOpen={isOpen} onClose={close} size="2xl" backdrop="blur" placement="center">
            <ModalContent>
                <ModalHeader className="justify-center text-xl pt-8">
                    {askPin ? `Enter ${chosen.title}'s PIN` : "Who's watching?"}
                </ModalHeader>
                <ModalBody className="items-center pb-10">
                    {askPin ? (
                        <>
                            <Avatar profile={chosen} size="w-24 h-24"/>
                            <InputOtp key={chosen.id} length={4} type="password" value={pin} onValueChange={setPin} autoFocus
                                      aria-label="PIN" size="lg" isDisabled={busy} isInvalid={!!error} errorMessage={error}
                                      onComplete={code => void switchTo(chosen, code)}/>
                            <Button variant="light" size="sm" isDisabled={busy} isLoading={busy} onPress={reset}
                                    startContent={busy ? undefined : <Icon icon="mdi:arrow-left" width="16"/>}>
                                {busy ? "Switching" : "Back to profiles"}
                            </Button>
                        </>
                    ) : (
                        <>
                            <ul className="flex flex-wrap justify-center gap-6 max-h-[60vh] overflow-y-auto p-2">
                                {profiles.map(p => (
                                    <li key={p.id}>
                                        <button type="button" disabled={busy} onClick={() => pick(p)}
                                                aria-current={p.current || undefined}
                                                className="group w-28 flex flex-col items-center gap-2 focus-visible:outline-none disabled:opacity-60">
                                            <span className={`relative rounded-full ring-2 ring-offset-2 ring-offset-content1 transition ${p.current ? "ring-primary" : "ring-transparent group-hover:ring-white/70 group-focus-visible:ring-white"}`}>
                                                <Avatar profile={p} size="w-24 h-24"/>
                                                {busy && chosen?.id === p.id && (
                                                    <span className="absolute inset-0 rounded-full bg-black/60 flex items-center justify-center"><Spinner size="sm"/></span>
                                                )}
                                            </span>
                                            <span className="text-sm font-medium max-w-full truncate" title={p.title}>{p.title}</span>
                                            <span className="text-xs text-default-500 h-4 -mt-1.5 flex items-center gap-1">
                                                {p.current ? "Watching now" : p.protected && <><Icon icon="mdi:lock" width="12"/>PIN</>}
                                            </span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
                        </>
                    )}
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
