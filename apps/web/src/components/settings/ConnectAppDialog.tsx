import {Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Radio, RadioGroup} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import qrcode from "qrcode-generator";
import {useEffect, useMemo, useState} from "react";
import {type ConnectAddress, connectApi, connectLink, formatCode, isInsecureRemote} from "../../lib/devices.ts";

/** A QR code as plain SVG squares, on white so phone cameras read it in dark mode too. */
function QrCode({text, size = 220}: { text: string; size?: number }) {
    const cells = useMemo(() => {
        const qr = qrcode(0, "M");
        qr.addData(text);
        qr.make();
        const count = qr.getModuleCount();
        const dark: string[] = [];
        for (let r = 0; r < count; r++) {
            for (let c = 0; c < count; c++) {
                if (qr.isDark(r, c)) dark.push(`M${c} ${r}h1v1h-1z`);
            }
        }
        return {count, path: dark.join("")};
    }, [text]);
    const quiet = 2;
    const box = cells.count + quiet * 2;
    return (
        <svg width={size} height={size} viewBox={`${-quiet} ${-quiet} ${box} ${box}`} role="img"
             aria-label="QR code for the Playarr app" className="rounded-lg bg-white shrink-0" shapeRendering="crispEdges">
            <path d={cells.path} fill="#09090b"/>
        </svg>
    );
}

/** The addresses to offer: the browser's own (when the phone could use it too), then the server's. */
function choices(addresses: ConnectAddress[]): { url: string; label: string }[] {
    const list: { url: string; label: string }[] = [];
    const origin = window.location.origin;
    const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
    if (!local) list.push({url: origin, label: "This browser's address"});
    for (const a of addresses) {
        if (list.some(c => c.url === a.url)) continue;
        list.push({url: a.url, label: a.kind === "public" ? "Away from home" : "Home network"});
    }
    return list;
}

function useCountdown(until: number | undefined) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!until) return;
        const id = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(id);
    }, [until]);
    return until ? Math.max(0, Math.round((until - now) / 1000)) : 0;
}

/**
 * Signs the Playarr app in as you: a QR code with this server's address and a
 * one-time code. The app scans it, or its address and code are typed.
 */
export default function ConnectAppDialog({onClose}: { onClose: () => void }) {
    const qc = useQueryClient();
    const offer = useMutation({mutationFn: connectApi.create});
    const [server, setServer] = useState<string>();
    const left = useCountdown(offer.data?.expiresAt);
    const expired = !!offer.data && left === 0;

    // One code per opening; a new one only on request.
    useEffect(() => {
        offer.mutate();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const options = useMemo(() => offer.data ? choices(offer.data.addresses) : [], [offer.data]);
    const chosen = server && options.some(o => o.url === server) ? server : options[0]?.url;

    const close = () => {
        void qc.invalidateQueries({queryKey: ["devices"]});
        onClose();
    };

    return (
        <Modal isOpen onClose={close} backdrop="blur" size="2xl">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-1">
                    Connect the Playarr app
                    <span className="text-sm font-normal text-default-500">
                        Scan this with the app on your phone or tablet. It signs in as you, without a password.
                    </span>
                </ModalHeader>
                <ModalBody>
                    {offer.isError ? (
                        <div className="flex flex-col items-center gap-3 py-8 text-center">
                            <Icon icon="mdi:alert-circle-outline" width="36" className="text-danger"/>
                            <p className="text-sm text-default-600">{(offer.error as Error).message}</p>
                            <Button size="sm" variant="flat" onPress={() => offer.mutate()}>Try again</Button>
                        </div>
                    ) : !offer.data || !chosen ? (
                        offer.data && !chosen ? (
                            <p className="text-sm text-default-500 py-8 text-center">
                                Playarr couldn't find an address a phone could use. Set one for away from home below, then try again.
                            </p>
                        ) : <div className="h-[220px] flex items-center justify-center"><Icon icon="mdi:loading" className="animate-spin" width="28"/></div>
                    ) : (
                        <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start">
                            <div className="relative">
                                <QrCode text={connectLink(chosen, offer.data.code)}/>
                                {expired && (
                                    <div className="absolute inset-0 rounded-lg bg-background/90 flex flex-col items-center justify-center gap-2">
                                        <p className="text-sm">This code has run out</p>
                                        <Button size="sm" color="primary" onPress={() => offer.mutate()}
                                                isLoading={offer.isPending}
                                                startContent={!offer.isPending && <Icon icon="mdi:refresh" width="16"/>}>New code</Button>
                                    </div>
                                )}
                            </div>
                            <div className="flex flex-col gap-4 min-w-0 flex-1">
                                <ol className="text-sm text-default-600 list-decimal pl-5 flex flex-col gap-1">
                                    <li>Open the Playarr app.</li>
                                    <li>Tap <span className="text-foreground">Scan a code</span> and point the camera here.</li>
                                </ol>
                                <div>
                                    <p className="text-xs text-default-500">No camera? Type the address and this code</p>
                                    <p className="font-mono text-2xl font-semibold tracking-widest text-primary">{formatCode(offer.data.code)}</p>
                                    <p className="text-xs text-default-500">
                                        {expired ? "Expired" : `Works once, for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}
                                    </p>
                                </div>
                                {options.length > 1 && (
                                    <RadioGroup size="sm" label="Address for the app" value={chosen} onValueChange={setServer}>
                                        {options.map(o => (
                                            <Radio key={o.url} value={o.url} description={o.label}>
                                                <span className="font-mono text-sm">{o.url}</span>
                                            </Radio>
                                        ))}
                                    </RadioGroup>
                                )}
                                {options.length === 1 && <p className="font-mono text-sm break-all">{chosen}</p>}
                                {isInsecureRemote(chosen) && (
                                    <div className="flex gap-2 text-xs text-warning bg-warning/10 rounded-lg p-2">
                                        <Icon icon="mdi:lock-open-alert-outline" width="16" className="shrink-0"/>
                                        <span>This address isn't on your home network and doesn't use HTTPS, so the app's sign-in could be read on the way.</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={close}>Done</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
