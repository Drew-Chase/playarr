import {Button, Checkbox, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Radio, RadioGroup, Select, SelectItem} from "@heroui/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useState} from "react";
import {useNavigate} from "react-router-dom";
import {toast} from "sonner";
import {DEVICES, optimizeApi, type Preset, QUALITIES} from "../../lib/optimize.ts";

/** Have Plex make smaller or more compatible copies of an item, or of a whole library, ahead of time. */
export default function OptimizeModal({title, source, section, many, onClose}: {
    title: string;
    source: { rating_key: string } | { library: string };
    section: string;
    /** It stands for several videos: a show, a season or a library. */
    many: boolean;
    onClose: () => void;
}) {
    const navigate = useNavigate();
    const qc = useQueryClient();
    const [preset, setPreset] = useState<Preset>("mobile");
    const [device, setDevice] = useState(DEVICES[0]);
    const [bitrate, setBitrate] = useState("8000");
    const [folder, setFolder] = useState("beside");
    const [unwatched, setUnwatched] = useState(false);
    const [limit, setLimit] = useState("");
    const {data: folders = []} = useQuery({queryKey: ["optimize", "folders", section], queryFn: () => optimizeApi.folders(section), enabled: !!section});
    const most = Number(limit);
    const badLimit = limit !== "" && (!Number.isInteger(most) || most < 1);

    const create = useMutation({
        mutationFn: () => optimizeApi.create({
            ...source, preset,
            ...(preset === "custom" ? {device, bitrate: bitrate === "original" ? null : Number(bitrate)} : {}),
            folder: folder === "beside" ? null : Number(folder),
            unwatched: many && unwatched, limit: many && limit ? most : null,
        }),
        onSuccess: () => {
            void qc.invalidateQueries({queryKey: ["optimize"]});
            toast.success(`Plex will optimize ${title}`, {action: {label: "View", onClick: () => navigate("/server/optimized")}});
            onClose();
        },
        onError: e => void toast.error(e.message),
    });

    return (
        <Modal isOpen onClose={onClose} size="lg" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5 pr-12">
                    Optimize
                    <span className="text-sm font-normal text-default-500 truncate">{title}</span>
                </ModalHeader>
                <ModalBody className="gap-5">
                    <p className="text-sm text-default-500">
                        Plex converts {many ? "the videos" : "the video"} once, in the background, so {many ? "they play" : "it plays"} without converting later. The originals stay as they are.
                    </p>
                    <RadioGroup aria-label="Version" value={preset} onValueChange={v => setPreset(v as Preset)}>
                        <Radio value="mobile" description="Small files for phones and slow connections">Mobile</Radio>
                        <Radio value="tv" description="1080p files most TVs play as they are">TV</Radio>
                        <Radio value="original" description="The quality of the original in a format that plays anywhere">Original quality</Radio>
                        <Radio value="custom" description="Choose the device and the quality">Custom</Radio>
                    </RadioGroup>
                    {preset === "custom" && (
                        <div className="grid sm:grid-cols-2 gap-3">
                            <Select label="Device" disallowEmptySelection selectedKeys={[device]} onChange={e => setDevice(e.target.value)}>
                                {DEVICES.map(d => <SelectItem key={d}>{d}</SelectItem>)}
                            </Select>
                            <Select label="Quality" disallowEmptySelection selectedKeys={[bitrate]} onChange={e => setBitrate(e.target.value)}>
                                {[["original", "Original"], ...QUALITIES.map(([k, name]) => [String(k), name])].map(([k, name]) => <SelectItem key={k}>{name}</SelectItem>)}
                            </Select>
                        </div>
                    )}
                    <Select label="Save the files" disallowEmptySelection selectedKeys={[folder]} onChange={e => setFolder(e.target.value)}>
                        {[["beside", "Beside the originals"], ...folders.map(f => [String(f.id), `In ${f.path}`])].map(([k, name]) => <SelectItem key={k}>{name}</SelectItem>)}
                    </Select>
                    {many && (
                        <div className="grid sm:grid-cols-2 gap-3 items-center">
                            <Input label="At most" placeholder="All of them" inputMode="numeric" value={limit} onValueChange={setLimit} isInvalid={badLimit}
                                   errorMessage="A whole number, 1 or more" endContent={<span className="text-sm text-default-500">videos</span>}/>
                            <Checkbox isSelected={unwatched} onValueChange={setUnwatched}><span className="text-sm">Only unwatched ones</span></Checkbox>
                        </div>
                    )}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isLoading={create.isPending} isDisabled={badLimit} onPress={() => create.mutate()}>Optimize</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
