import {Button, Chip, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {format, formatDistanceToNowStrict} from "date-fns";
import {useState} from "react";
import {useNavigate} from "react-router-dom";
import {useDevices, useRemoveDevice} from "../../hooks/useDevices.ts";
import {type Device, platformIcon, platformName} from "../../lib/devices.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {Loading, Problem, SettingsCard, SettingsList} from "./SettingsKit.tsx";

/** Seen within the last few minutes counts as now. */
const ACTIVE_MS = 5 * 60_000;

function DeviceRow({device, everyone, signingOut, onSignOut}: {
    device: Device; everyone: boolean; signingOut: boolean; onSignOut: () => void;
}) {
    const seen = new Date(device.lastSeen);
    const active = Date.now() - device.lastSeen < ACTIVE_MS;
    return (
        <div className="flex flex-wrap items-center gap-3 py-3">
            <div className="w-10 h-10 rounded-lg bg-default-100 flex items-center justify-center shrink-0">
                <Icon icon={platformIcon(device.platform)} width="20" className="text-default-500"/>
            </div>
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">
                    {device.name} <span className="text-default-500 font-normal">· {platformName(device.platform)}</span>
                </p>
                <p className="text-xs text-default-500">
                    {active
                        ? <span className="text-primary">Active now</span>
                        : <span title={format(seen, "PPP 'at' p")}>Last seen {formatDistanceToNowStrict(seen, {addSuffix: true})}</span>}
                    {" · "}Signed in {format(new Date(device.createdAt), "PP")}
                    {everyone && <> · {device.userTitle ?? `User ${device.userId}`}</>}
                </p>
            </div>
            {device.current && <Chip size="sm" variant="flat" color="primary">This device</Chip>}
            <Button size="sm" variant="flat" color="danger" isLoading={signingOut} onPress={onSignOut}
                    startContent={!signingOut && <Icon icon="mdi:logout" width="16"/>}>Sign out</Button>
        </div>
    );
}

/** Apps and TVs signed in with a device token; admins can see everyone's. */
export default function DevicesPage() {
    const {can} = useAuth();
    const navigate = useNavigate();
    const [everyone, setEveryone] = useState(false);
    const showAll = everyone && can("users.manage");
    const {data, isLoading, error} = useDevices(showAll);
    const remove = useRemoveDevice();
    const [confirming, setConfirming] = useState<Device | null>(null);

    return (
        <div className="flex flex-col gap-6 max-w-4xl">
            <SettingsCard id="devices" title={showAll ? "Everyone's devices" : "Your devices"}
                          description="Apps and TVs signed in to Playarr. Browsers use their own sign-in and aren't listed."
                          actions={<>
                              {can("users.manage") && (
                                  <Switch size="sm" isSelected={everyone} onValueChange={setEveryone}>Everyone</Switch>
                              )}
                              <Button size="sm" color="primary" onPress={() => navigate("/pair")}
                                      startContent={<Icon icon="mdi:qrcode-scan" width="16"/>}>Pair a TV</Button>
                          </>}>
                {isLoading ? <Loading/> : error ? <Problem text={(error as Error).message}/> : !data?.length ? (
                    <div className="flex flex-col items-center text-center gap-2 py-8 text-default-500">
                        <Icon icon="mdi:devices" width="36"/>
                        <p className="text-sm">No apps or TVs are signed in</p>
                        <p className="text-xs max-w-sm">Sign in from the Playarr app, or scan the code a TV shows with your phone to pair it.</p>
                    </div>
                ) : (
                    <SettingsList>
                        {data.map(d => (
                            <DeviceRow key={d.id} device={d} everyone={showAll}
                                       signingOut={remove.isPending && remove.variables === d.id}
                                       onSignOut={() => setConfirming(d)}/>
                        ))}
                    </SettingsList>
                )}
            </SettingsCard>

            {confirming && (
                <Modal isOpen onClose={() => setConfirming(null)} backdrop="blur">
                    <ModalContent>
                        <ModalHeader>Sign out {confirming.name}?</ModalHeader>
                        <ModalBody className="text-sm text-default-600">
                            <p>The {platformName(confirming.platform)} device stops working with Playarr at once, including anything it's playing. It can be signed in again later.</p>
                        </ModalBody>
                        <ModalFooter>
                            <Button variant="light" onPress={() => setConfirming(null)}>Cancel</Button>
                            <Button color="danger" onPress={() => {
                                remove.mutate(confirming.id);
                                setConfirming(null);
                            }}>Sign out</Button>
                        </ModalFooter>
                    </ModalContent>
                </Modal>
            )}
        </div>
    );
}
