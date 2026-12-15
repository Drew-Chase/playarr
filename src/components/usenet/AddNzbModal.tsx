import {Button, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Switch, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useRef, useState} from "react";
import {toast} from "sonner";
import {useUsenetAction, useUsenetCategories} from "../../hooks/useUsenet.ts";
import {type AddOptions, PRIORITIES, type UsenetPriority, usenetApi} from "../../lib/usenet.ts";
import {formatFileSize} from "../../lib/utils.ts";

/** Add NZBs to the downloader: upload files (or drop them) or give a URL. */
export default function AddNzbModal({isOpen, onClose}: { isOpen: boolean; onClose: () => void }) {
    const [mode, setMode] = useState<"file" | "url">("file");
    const [files, setFiles] = useState<File[]>([]);
    const [url, setUrl] = useState("");
    const [name, setName] = useState("");
    const [category, setCategory] = useState("");
    const [priority, setPriority] = useState<UsenetPriority | "">("");
    const [password, setPassword] = useState("");
    const [paused, setPaused] = useState(false);
    const [dragging, setDragging] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const {data: categories} = useUsenetCategories(isOpen);

    const reset = () => {
        setFiles([]);
        setUrl("");
        setName("");
        setPassword("");
        setPaused(false);
    };
    const add = useUsenetAction(async () => {
        const opts: AddOptions = {
            name: name.trim() || undefined, category: category || undefined, priority: priority || undefined,
            password: password || undefined, paused,
        };
        if (mode === "url") return usenetApi.addUrl(url.trim(), opts);
        const r = await usenetApi.uploadNzbs(files, opts);
        r.errors.forEach(e => toast.warning(e));
        return r;
    }, () => (mode === "file" && files.length > 1 ? `Added ${files.length} NZBs` : "Added to the queue"));

    const pick = (list: FileList | null) => {
        if (!list) return;
        const nzbs = Array.from(list).filter(f => /\.nzb(\.gz)?$/i.test(f.name));
        if (nzbs.length < list.length) toast.warning("Only .nzb files can be added");
        setFiles(prev => [...prev, ...nzbs.filter(n => !prev.some(p => p.name === n.name))]);
    };
    const ready = mode === "url" ? /^https?:\/\/\S+$/i.test(url.trim()) : files.length > 0;

    return (
        <Modal isOpen={isOpen} onClose={onClose} size="lg" backdrop="blur">
            <ModalContent>
                {close => (
                    <>
                        <ModalHeader>Add NZB</ModalHeader>
                        <ModalBody className="gap-4">
                            <Tabs aria-label="Source" size="sm" selectedKey={mode} onSelectionChange={k => setMode(k as "file" | "url")}>
                                <Tab key="file" title={<span className="flex items-center gap-1.5"><Icon icon="mdi:file-upload-outline" width="16"/>File</span>}/>
                                <Tab key="url" title={<span className="flex items-center gap-1.5"><Icon icon="mdi:link-variant" width="16"/>URL</span>}/>
                            </Tabs>
                            {mode === "file" ? (
                                <div>
                                    <button type="button" onClick={() => input.current?.click()}
                                            onDragOver={e => {
                                                e.preventDefault();
                                                setDragging(true);
                                            }}
                                            onDragLeave={() => setDragging(false)}
                                            onDrop={e => {
                                                e.preventDefault();
                                                setDragging(false);
                                                pick(e.dataTransfer.files);
                                            }}
                                            className={`w-full flex flex-col items-center gap-2 py-8 rounded-2xl border-2 border-dashed transition-colors ${
                                                dragging ? "border-primary bg-primary/10" : "border-white/10 hover:border-white/25 bg-content2/40"}`}>
                                        <Icon icon="mdi:tray-arrow-up" width="30" className="text-default-400"/>
                                        <span className="text-sm font-medium">Drop NZB files here, or choose them</span>
                                        <span className="text-xs text-default-500">.nzb and .nzb.gz, several at once</span>
                                    </button>
                                    <input ref={input} type="file" accept=".nzb,.gz" multiple hidden
                                           onChange={e => {
                                               pick(e.target.files);
                                               e.target.value = "";
                                           }}/>
                                    {files.length > 0 && (
                                        <ul className="mt-3 flex flex-col gap-1">
                                            {files.map(f => (
                                                <li key={f.name} className="flex items-center gap-2 text-sm px-2 py-1.5 rounded-lg bg-content2/50">
                                                    <Icon icon="mdi:file-document-outline" width="16" className="text-default-400"/>
                                                    <span className="flex-1 truncate">{f.name}</span>
                                                    <span className="text-xs text-default-500 tabular-nums">{formatFileSize(f.size)}</span>
                                                    <Button isIconOnly size="sm" variant="light" aria-label={`Remove ${f.name}`}
                                                            onPress={() => setFiles(files.filter(x => x !== f))}>
                                                        <Icon icon="mdi:close" width="16"/>
                                                    </Button>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                            ) : (
                                <Input label="NZB URL" placeholder="https://…" value={url} onValueChange={setUrl} autoFocus
                                       description="Playarr downloads the NZB itself."/>
                            )}
                            <div className="grid grid-cols-2 gap-3">
                                <Select label="Category" size="sm" selectedKeys={category ? [category] : []}
                                        onSelectionChange={k => setCategory(String(Array.from(k)[0] ?? ""))}
                                        placeholder="Default">
                                    {(categories ?? []).map(c => <SelectItem key={c.name}>{c.name}</SelectItem>)}
                                </Select>
                                <Select label="Priority" size="sm" selectedKeys={priority ? [priority] : []} placeholder="From the category"
                                        onSelectionChange={k => setPriority((Array.from(k)[0] as UsenetPriority) ?? "")}>
                                    {PRIORITIES.map(p => <SelectItem key={p.key}>{p.label}</SelectItem>)}
                                </Select>
                                {(mode === "url" || files.length <= 1) && (
                                    <Input label="Name" size="sm" placeholder="From the NZB" value={name} onValueChange={setName}/>
                                )}
                                <Input label="Archive password" size="sm" type="password" value={password} onValueChange={setPassword}
                                       autoComplete="off"/>
                            </div>
                            <Switch size="sm" isSelected={paused} onValueChange={setPaused}>Add paused</Switch>
                        </ModalBody>
                        <ModalFooter>
                            <Button variant="light" onPress={close}>Cancel</Button>
                            <Button color="primary" isDisabled={!ready} isLoading={add.isPending}
                                    startContent={!add.isPending && <Icon icon="mdi:plus" width="18"/>}
                                    onPress={() => add.mutate(undefined, {
                                        onSuccess: () => {
                                            reset();
                                            close();
                                        },
                                    })}>
                                Add
                            </Button>
                        </ModalFooter>
                    </>
                )}
            </ModalContent>
        </Modal>
    );
}
