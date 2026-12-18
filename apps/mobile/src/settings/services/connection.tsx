// Where Playarr reaches Plex, Sonarr or Radarr, as the web's PlexSettings,
// SonarrSettings and RadarrSettings: an address and a secret. The API never
// returns the secret, only whether it is set; a new one is sent only when
// typed, and the server keeps the old one when the field is left empty.
import {useEffect, useState} from "react";
import {Text, View} from "react-native";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type ConnectionTestResult, type RedactedSettings} from "@playarr/core";
import {Button, Chip, Input, toast} from "@playarr/ui-native";
import {errorText, Group} from "./kit";

export type Service = "plex" | "sonarr" | "radarr";

const META: Record<Service, { name: string; placeholder: string; secret: string }> = {
    plex: {name: "Plex", placeholder: "http://192.168.1.100:32400", secret: "Server admin token"},
    sonarr: {name: "Sonarr", placeholder: "http://localhost:8989", secret: "API key"},
    radarr: {name: "Radarr", placeholder: "http://localhost:7878", secret: "API key"},
};

/** The redacted settings, under the web's query key. */
export function useServiceSettings() {
    return useQuery({queryKey: ["settings"], queryFn: () => api.get<RedactedSettings>("/settings")});
}

export function ConnectionForm({service}: { service: Service }) {
    const qc = useQueryClient();
    const {data} = useServiceSettings();
    const meta = META[service];
    const current = data?.[service];
    const hasSecret = current ? ("has_token" in current ? current.has_token : current.has_api_key) : false;
    const [url, setUrl] = useState(current?.url ?? "");
    const [secret, setSecret] = useState("");
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const [result, setResult] = useState<ConnectionTestResult | null>(null);
    useEffect(() => {
        if (current?.url != null) setUrl(current.url);
    }, [current?.url]);

    const body = service === "plex" ? {url, token: secret || undefined} : {url, api_key: secret};
    const save = async () => {
        setSaving(true);
        try {
            await api.put(`/settings/${service}`, body);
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
            setResult(await api.post<ConnectionTestResult>(`/settings/test/${service}`, service === "plex" ? {url, token: secret} : {url, api_key: secret}));
        } catch {
            setResult({success: false, message: "Request failed"});
        } finally {
            setTesting(false);
        }
    };

    return (
        <Group title="Connection" right={<Chip color={hasSecret ? "success" : "warning"}>{hasSecret ? `${meta.secret} set` : `No ${meta.secret.toLowerCase()}`}</Chip>}>
            <View className="px-4 py-4 gap-4">
                <Text className="text-default-500 text-xs">
                    {service === "plex" ? "The Plex server Playarr reads from and the token it uses" : `Where Playarr reaches ${meta.name}`}
                </Text>
                <Input label={`${meta.name} URL`} value={url} onChangeText={setUrl} placeholder={meta.placeholder}
                       autoCapitalize="none" autoCorrect={false} keyboardType="url"/>
                <Input label={meta.secret} value={secret} onChangeText={setSecret} secureTextEntry autoCapitalize="none" autoCorrect={false}
                       placeholder={hasSecret ? "Set. Type a new one to replace it" : `Enter the ${meta.secret.toLowerCase()}`}
                       description={service === "plex" ? "Required for library access. Found in the Plex server's XML settings." : undefined}/>
                <View className="flex-row items-center gap-2">
                    <Button color="primary" isLoading={saving} isDisabled={!url.trim()} onPress={save}>Save</Button>
                    <Button variant="flat" icon="mdi:connection" isLoading={testing} onPress={test}>Test</Button>
                </View>
                {result ? <Chip color={result.success ? "success" : "danger"} icon={result.success ? "mdi:check" : "mdi:close"}>{result.message}</Chip> : null}
            </View>
        </Group>
    );
}
