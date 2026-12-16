import {Button, Input} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation} from "@tanstack/react-query";
import {useState} from "react";
import {toast} from "sonner";

type KeyReply = { api_key: string };

/** An API key other apps use for Playarr: hidden until asked for, to copy or replace. */
export default function ApiKeyField({reveal: read, regenerate, onRegenerated}: {
    reveal: () => Promise<KeyReply>;
    regenerate: () => Promise<KeyReply>;
    onRegenerated: () => void;
}) {
    const [key, setKey] = useState<string | null>(null);
    const onError = (e: Error) => void toast.error(e.message);
    const reveal = useMutation({mutationFn: read, onSuccess: r => setKey(r.api_key), onError});
    const regen = useMutation({
        mutationFn: regenerate,
        onSuccess: r => {
            setKey(r.api_key);
            onRegenerated();
        },
        onError,
    });
    return (
        <div className="flex flex-wrap items-center gap-2">
            <Input size="sm" className="max-w-md font-mono" aria-label="API key" readOnly value={key ?? "••••••••••••••••••••••••••••••••"}
                   endContent={key && (
                       <Button isIconOnly size="sm" variant="light" aria-label="Copy the API key"
                               onPress={() => navigator.clipboard.writeText(key).then(() => toast.success("Copied"))}>
                           <Icon icon="mdi:content-copy" width="16"/>
                       </Button>
                   )}/>
            {!key && <Button size="sm" variant="flat" isLoading={reveal.isPending} onPress={() => reveal.mutate()}>Show</Button>}
            <Button size="sm" variant="light" color="danger" isLoading={regen.isPending} onPress={() => regen.mutate()}>Make a new key</Button>
        </div>
    );
}
