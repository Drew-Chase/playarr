import {Button, Input} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {useState} from "react";
import {toast} from "sonner";
import {useIndexerApps} from "../../hooks/useUsenet.ts";
import {type IndexerApp, indexerApi} from "../../lib/usenet.ts";
import ApiKeyField from "../settings/ApiKeyField.tsx";
import {Loading, Problem, SettingsCard, SettingsSubheading} from "../settings/SettingsKit.tsx";

function AppRow({app, address, canAdd}: { app: IndexerApp; address: string; canAdd: boolean }) {
    const queryClient = useQueryClient();
    const service = app.service.toLowerCase();
    const onError = (e: Error) => void toast.error(e.message);
    const done = (next: IndexerApp, message: string) => {
        queryClient.setQueryData<IndexerApp[]>(["indexers", "apps"], all => all?.map(a => (a.service === next.service ? next : a)));
        toast.success(message);
    };
    const connect = useMutation({
        mutationFn: () => indexerApi.connectApp(service, address),
        onSuccess: next => done(next, app.connected ? `${app.service} is up to date` : `Added to ${app.service}`),
        onError,
    });
    const remove = useMutation({
        mutationFn: () => indexerApi.disconnectApp(service),
        onSuccess: next => done(next, `Removed from ${app.service}`),
        onError,
    });
    const [icon, color, text] = app.error ? ["mdi:alert-circle-outline", "text-danger", app.error]
        : !app.connected ? ["mdi:circle-outline", "text-default-400", "Playarr isn't one of its indexers yet"]
            : !app.enabled ? ["mdi:pause-circle-outline", "text-warning", `Added, but turned off in ${app.service}`]
                : ["mdi:check-circle", "text-success", `Searches through Playarr at ${app.url}`];
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <Icon icon={icon} width="20" className={`${color} shrink-0`}/>
            <div className="flex-1 min-w-[12rem]">
                <p className="text-sm font-medium">{app.service}</p>
                <p className="text-xs text-default-500 break-words">{text}</p>
                {app.connected && app.others > 0 && (
                    <p className="text-xs text-warning mt-0.5">
                        It also searches {app.others} other Usenet {app.others === 1 ? "indexer" : "indexers"}. Turn off any that are in Playarr too, or they are searched twice.
                    </p>
                )}
            </div>
            {!app.error && (
                <div className="flex gap-2">
                    {app.connected && (
                        <Button size="sm" variant="light" color="danger" isLoading={remove.isPending} onPress={() => remove.mutate()}>Remove</Button>
                    )}
                    <Button size="sm" color={app.connected ? "default" : "primary"} variant={app.connected ? "flat" : "solid"} isLoading={connect.isPending}
                            isDisabled={!canAdd || !address.trim()} onPress={() => connect.mutate()}>
                        {app.connected ? "Update" : `Add to ${app.service}`}
                    </Button>
                </div>
            )}
        </div>
    );
}

/** Playarr as the one indexer of Sonarr, Radarr and other apps. */
export default function IndexerAppsCard({canAdd}: { canAdd: boolean }) {
    const queryClient = useQueryClient();
    const {data: apps, isLoading, isError, error} = useIndexerApps();
    const [typed, setTyped] = useState<string | null>(null);
    const address = typed ?? apps?.find(a => a.url)?.url ?? window.location.origin;

    const updateApps = async () => {
        const connected = (apps ?? []).filter(a => a.connected);
        const results = await Promise.allSettled(connected.map(a => indexerApi.connectApp(a.service.toLowerCase(), a.url ?? address)));
        const failed = connected.filter((_, i) => results[i].status === "rejected").map(a => a.service);
        void queryClient.invalidateQueries({queryKey: ["indexers", "apps"]});
        if (failed.length) toast.error(`Couldn't give ${failed.join(" and ")} the new key`, {description: "Press Update once it can be reached."});
        else toast.success("New API key made", {description: connected.length ? `${connected.map(a => a.service).join(" and ")} got it too.` : undefined});
    };

    return (
        <SettingsCard id="apps" title="Use in Sonarr and Radarr"
                      description="Playarr answers as a single Newznab indexer that searches all of the indexers above, under their own limits. Their API keys stay here.">
            {isLoading ? <Loading/> : isError ? <Problem text={`Couldn't ask Sonarr and Radarr: ${(error as Error).message}`}/> : !!apps?.length && (
                <div>
                    <Input size="sm" className="max-w-md" label="Playarr's address" value={address} onValueChange={setTyped}
                           description="As Sonarr and Radarr reach it. Between containers that is usually http://playarr:3698."/>
                    <div className="divide-y divide-white/[0.06] mt-2">
                        {apps.map(a => <AppRow key={a.service} app={a} address={address} canAdd={canAdd}/>)}
                    </div>
                    {!canAdd && <p className="text-xs text-default-500">Add an indexer and save it first.</p>}
                </div>
            )}
            <div className="flex flex-col gap-3">
                <SettingsSubheading>Other apps</SettingsSubheading>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                    <div><p className="text-xs text-default-500">URL</p><p className="font-mono break-all">{address.replace(/\/+$/, "")}/newznab</p></div>
                    <div><p className="text-xs text-default-500">API path</p><p className="font-mono">/api</p></div>
                </div>
                <ApiKeyField reveal={indexerApi.apiKey} regenerate={indexerApi.regenerateApiKey} onRegenerated={() => void updateApps()}/>
            </div>
        </SettingsCard>
    );
}
