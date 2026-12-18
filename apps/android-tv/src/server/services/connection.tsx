// Where Playarr reaches Plex, Sonarr or Radarr, the phone's ConnectionForm
// (apps/mobile/src/settings/services/connection.tsx): the address and the
// secret, both typed with the keyboard dialog or on a phone. The server never
// sends the secret back, only whether it has one ("Saved"); a new one goes
// out only when typed. Test checks what is on screen; Save sends it.
import {useEffect, useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {api, type ConnectionTestResult} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {connectionBody, connectionTestBody, errorText, hasServiceSecret, type Service, SERVICE_META, useServiceSettings} from "@playarr/app-native";
import {Group, Row, SaveBar, StatusChip, TextRow} from "../kit";
import {DirtyScope, TestResult} from "./ui";

export function ConnectionGroup({service}: { service: Service }) {
    return <DirtyScope><Connection service={service}/></DirtyScope>;
}

function Connection({service}: { service: Service }) {
    const qc = useQueryClient();
    const {data} = useServiceSettings();
    const meta = SERVICE_META[service];
    const saved = data?.[service]?.url ?? "";
    const hasSecret = hasServiceSecret(data, service);
    const [url, setUrl] = useState(saved);
    const [secret, setSecret] = useState("");
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const [result, setResult] = useState<ConnectionTestResult | null>(null);
    useEffect(() => setUrl(saved), [saved]);

    const dirty = url.trim() !== saved || secret !== "";
    const save = async () => {
        setSaving(true);
        try {
            await api.put(`/settings/${service}`, connectionBody(service, url.trim(), secret));
            toast.success(`${meta.name} settings saved`);
            setSecret("");
            await qc.invalidateQueries({queryKey: ["settings"]});
        } catch (e) {
            toast.error(`Failed to save: ${errorText(e)}`);
        } finally {
            setSaving(false);
        }
    };
    const test = async () => {
        setTesting(true);
        setResult(null);
        try {
            setResult(await api.post<ConnectionTestResult>(`/settings/test/${service}`, connectionTestBody(service, url.trim(), secret)));
        } catch {
            setResult({success: false, message: "Request failed"});
        } finally {
            setTesting(false);
        }
    };

    return (
        <>
            <Group title="Connection" detail={service === "plex" ? "The Plex server Playarr reads from and the token it uses" : `Where Playarr reaches ${meta.name}`}
                   right={<StatusChip label={hasSecret ? `${meta.secret} set` : `No ${meta.secret.toLowerCase()}`} tone={hasSecret ? "success" : "warning"}/>}>
                <TextRow label={`${meta.name} URL`} kind="url" value={url} placeholder={meta.placeholder} onChange={setUrl} canBeEmpty={false}
                         what={`${meta.name}'s address`}/>
                <TextRow label={meta.secret} kind="key" secret saved={hasSecret} value={secret} onChange={setSecret}
                         detail={service === "plex" ? "Required for library access. Found in the Plex server's XML settings." : `In ${meta.name}: Settings, General, Security.`}
                         placeholder={hasSecret ? "Set. Type a new one to replace it" : `Enter the ${meta.secret.toLowerCase()}`}
                         what={`the ${meta.secret.toLowerCase()}`}/>
                <Row label={testing ? "Testing…" : "Test the connection"} icon="mdi:connection" chevron={false} disabled={!url.trim()}
                     detail="With the address and key on screen, saved or not" onPress={() => !testing && void test()}/>
                <TestResult result={result}/>
            </Group>
            <SaveBar dirty={dirty} saving={saving} canSave={!!url.trim()} problem={!url.trim() ? "The address can't be empty" : undefined}
                     onDiscard={() => {
                         setUrl(saved);
                         setSecret("");
                     }}
                     onSave={() => void save()}/>
        </>
    );
}
