import {Avatar, Button, Card, CardBody, Input, Select, SelectItem, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery} from "@tanstack/react-query";
import {formatDistanceToNowStrict} from "date-fns";
import {useState} from "react";
import {useNavigate, useSearchParams} from "react-router-dom";
import {devicesApi, formatCode, platformIcon, platformName} from "../lib/devices.ts";
import {plexApi} from "../lib/plex.ts";
import {useAuth} from "../providers/AuthProvider.tsx";

const CODE_LEN = 8;

/** Type the code a TV shows, when the QR code wasn't scanned. */
function EnterCode({onCode}: { onCode: (code: string) => void }) {
    const [value, setValue] = useState("");
    const clean = value.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, CODE_LEN);
    return (
        <form className="flex flex-col gap-4" onSubmit={e => {
            e.preventDefault();
            if (clean.length === CODE_LEN) onCode(clean);
        }}>
            <Input aria-label="Code on the TV" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck="false"
                   placeholder="ABCD-2345" value={formatCode(clean)} onValueChange={setValue}
                   classNames={{input: "text-center text-2xl font-mono tracking-[0.3em] uppercase"}} size="lg"/>
            <Button type="submit" color="primary" size="lg" isDisabled={clean.length !== CODE_LEN}>Next</Button>
            <p className="text-xs text-default-500 text-center">
                Open Playarr on the TV and choose to sign in with your phone. It shows a QR code and this code.
            </p>
        </form>
    );
}

/** Who to sign the TV in as: you, or a profile of your Plex Home. */
function useProfiles() {
    return useQuery({queryKey: ["auth", "profiles"], queryFn: plexApi.getProfiles, retry: false});
}

function Approve({code, onDone, onOther}: { code: string; onDone: (name: string) => void; onOther: () => void }) {
    const {user} = useAuth();
    const pairing = useQuery({
        queryKey: ["pairing", code], queryFn: () => devicesApi.pairing(code), retry: false,
        // The approval page is useless once the code is gone; notice it.
        refetchInterval: 30_000,
    });
    const profiles = useProfiles();
    const others = (profiles.data ?? []).filter(p => !p.current);
    const [profile, setProfile] = useState<string>("me");
    const [pin, setPin] = useState("");
    const chosen = others.find(p => String(p.id) === profile);
    const approve = useMutation({
        mutationFn: () => devicesApi.approve(code, chosen?.id, chosen?.protected ? pin : undefined),
        onSuccess: r => onDone(r.name),
    });

    if (pairing.isLoading) return <div className="flex justify-center py-10"><Spinner/></div>;
    if (pairing.error || !pairing.data) {
        return (
            <div className="flex flex-col items-center text-center gap-3 py-4">
                <Icon icon="mdi:television-off" width="40" className="text-default-400"/>
                <p className="text-sm text-default-600">{(pairing.error as Error | null)?.message ?? "That code isn't waiting any more."}</p>
                <Button variant="flat" onPress={onOther}>Enter another code</Button>
            </div>
        );
    }
    const p = pairing.data;
    return (
        <div className="flex flex-col gap-5">
            <Card className="bg-default-100/60" shadow="none">
                <CardBody className="flex flex-row items-center gap-4">
                    <div className="w-12 h-12 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
                        <Icon icon={platformIcon(p.platform)} width="26"/>
                    </div>
                    <div className="min-w-0">
                        <p className="font-medium truncate">{p.name}</p>
                        <p className="text-xs text-default-500">
                            {platformName(p.platform)} · code {formatCode(p.code)} · expires {formatDistanceToNowStrict(new Date(p.expiresAt), {addSuffix: true})}
                        </p>
                    </div>
                </CardBody>
            </Card>

            {others.length > 0 && (
                <Select label="Sign it in as" selectedKeys={[profile]} disallowEmptySelection
                        onSelectionChange={k => {
                            setProfile(String(Array.from(k)[0] ?? "me"));
                            setPin("");
                        }}>
                    {[
                        <SelectItem key="me" textValue={user?.title ?? "You"}
                                    startContent={<Avatar size="sm" src={user?.thumb} name={user?.title}/>}>
                            {user?.title ?? "You"} (you)
                        </SelectItem>,
                        ...others.map(o => (
                            <SelectItem key={String(o.id)} textValue={o.title}
                                        startContent={<Avatar size="sm" src={o.thumb || undefined} name={o.title}/>}
                                        endContent={o.protected ? <Icon icon="mdi:lock-outline" width="16" className="text-default-400"/> : undefined}>
                                {o.title}
                            </SelectItem>
                        )),
                    ]}
                </Select>
            )}
            {chosen?.protected && (
                <Input label={`${chosen.title}'s PIN`} type="password" inputMode="numeric" maxLength={8}
                       value={pin} onValueChange={v => setPin(v.replace(/\D/g, ""))}/>
            )}

            {approve.error && <p className="text-sm text-danger">{(approve.error as Error).message}</p>}
            <p className="text-xs text-default-500">
                Only approve a TV you can see in front of you. It will be able to do whatever {chosen ? chosen.title : "you"} can do in Playarr until it's signed out.
            </p>
            <div className="flex gap-2">
                <Button variant="flat" className="flex-1" onPress={onOther}>Not this one</Button>
                <Button color="primary" className="flex-1" isLoading={approve.isPending}
                        isDisabled={!!chosen?.protected && pin.length < 4}
                        onPress={() => approve.mutate()}>Sign in the TV</Button>
            </div>
        </div>
    );
}

/** `/pair?code=…`: what a TV's QR code opens. Approve the TV from a phone. */
export default function Pair() {
    const [params, setParams] = useSearchParams();
    const navigate = useNavigate();
    const code = (params.get("code") ?? "").replace(/[^a-z0-9]/gi, "").toUpperCase();
    const [done, setDone] = useState<string | null>(null);
    const setCode = (c: string | null) => setParams(c ? {code: c} : {}, {replace: true});

    return (
        <div className="min-h-[70vh] flex items-center justify-center px-4 py-10">
            <div className="w-full max-w-md flex flex-col gap-6">
                <div className="text-center flex flex-col items-center gap-3">
                    <div className="w-14 h-14 rounded-2xl bg-primary/15 text-primary flex items-center justify-center">
                        <Icon icon={done ? "mdi:check-bold" : "mdi:television-play"} width="30"/>
                    </div>
                    <h1 className="text-2xl font-bold">{done ? `${done} is signed in` : "Sign in a TV"}</h1>
                    <p className="text-sm text-default-500">
                        {done ? "It finishes on its own in a few seconds. You can put your phone away."
                            : code ? "Check this is the TV in front of you." : "Enter the code shown on the TV."}
                    </p>
                </div>
                {done ? (
                    <div className="flex gap-2">
                        <Button variant="flat" className="flex-1" onPress={() => {
                            setDone(null);
                            setCode(null);
                        }}>Pair another</Button>
                        <Button color="primary" className="flex-1" onPress={() => navigate("/server/devices")}>Your devices</Button>
                    </div>
                ) : code.length === CODE_LEN ? (
                    <Approve key={code} code={code} onDone={setDone} onOther={() => setCode(null)}/>
                ) : (
                    <EnterCode onCode={setCode}/>
                )}
            </div>
        </div>
    );
}
