// Push notifications to the Playarr app: which kinds this person wants,
// saved to the account (the phone app's Settings shows the same switches),
// and the phones that can get them. Browsers get no pushes.
import {Button, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "react-router-dom";
import {toast} from "sonner";
import {PUSH_CATEGORIES, pushApi, type PushCategory, type PushCategoryKey, type PushPreferences, platformIcon, platformName} from "@playarr/core";
import {useDevices} from "../../hooks/useDevices.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {Loading, Problem, SettingsCard, SettingsList, SettingsSubheading} from "./SettingsKit.tsx";

const QUERY_KEY = ["push-preferences"];
const FOR_SERVER = new Set<PushCategoryKey>(PUSH_CATEGORIES.filter(c => c.permission).map(c => c.key));
/** Platforms of the phone app; TVs and browsers don't get pushes. */
const PHONES = new Set(["android", "ios", "ipados"]);

function KindRow({category, onChange}: { category: PushCategory; onChange: (on: boolean) => void }) {
    return (
        <div className="py-3">
            <Switch size="sm" isSelected={category.enabled} onValueChange={onChange} classNames={{base: "max-w-none w-full flex-row-reverse justify-between gap-4"}}>
                <div className="flex flex-col">
                    <span className="text-sm">{category.label}</span>
                    <span className="text-xs text-default-500">{category.description}</span>
                </div>
            </Switch>
        </div>
    );
}

export default function PushNotificationsPage() {
    const {isGuest} = useAuth();
    const navigate = useNavigate();
    const qc = useQueryClient();
    const {data, isLoading, error} = useQuery({queryKey: QUERY_KEY, queryFn: pushApi.preferences, enabled: !isGuest});
    const devices = useDevices(false);
    const save = useMutation({
        mutationFn: pushApi.savePreferences,
        onMutate: changes => {
            const before = qc.getQueryData<PushPreferences>(QUERY_KEY);
            if (before) {
                qc.setQueryData<PushPreferences>(QUERY_KEY, {
                    categories: before.categories.map(c => (c.key in changes ? {...c, enabled: !!changes[c.key]} : c)),
                });
            }
            return {before};
        },
        onSuccess: next => qc.setQueryData(QUERY_KEY, next),
        onError: (e: Error, _changes, ctx) => {
            if (ctx?.before) qc.setQueryData(QUERY_KEY, ctx.before);
            toast.error(`Could not save: ${e.message}`);
        },
    });
    const test = useMutation({
        mutationFn: pushApi.test,
        onSuccess: ({devices}) => devices
            ? toast.success(`Sent a test to ${devices} ${devices === 1 ? "device" : "devices"}`)
            : toast.error("None of your devices gets notifications yet. Sign in to the Playarr app on a phone first."),
        onError: (e: Error) => void toast.error(e.message),
    });

    if (isGuest) {
        return (
            <div className="max-w-4xl">
                <SettingsCard id="push" title="Push notifications">
                    <p className="text-sm text-default-500">Guests don't get notifications. Sign in with your own Plex account to get them.</p>
                </SettingsCard>
            </div>
        );
    }

    const categories = data?.categories ?? [];
    const mine = categories.filter(c => !FOR_SERVER.has(c.key));
    const server = categories.filter(c => FOR_SERVER.has(c.key));
    const row = (c: PushCategory) => <KindRow key={c.key} category={c} onChange={on => save.mutate({[c.key]: on})}/>;
    const phones = (devices.data ?? []).filter(d => PHONES.has(d.platform));

    return (
        <div className="flex flex-col gap-6 max-w-4xl">
            <SettingsCard id="kinds" title="What to tell you"
                          description="Sent to the Playarr app on your phones. Saved to your account, so every phone follows."
                          actions={
                              <Button size="sm" variant="flat" isLoading={test.isPending} onPress={() => test.mutate()}
                                      startContent={!test.isPending && <Icon icon="mdi:bell-ring-outline" width="16"/>}>Send a test</Button>
                          }>
                {isLoading ? <Loading/> : error ? <Problem text={(error as Error).message}/> : (
                    <div>
                        {mine.length > 0 && <SettingsList>{mine.map(row)}</SettingsList>}
                        {server.length > 0 && (
                            <>
                                <SettingsSubheading>Running the server</SettingsSubheading>
                                <SettingsList>{server.map(row)}</SettingsList>
                            </>
                        )}
                    </div>
                )}
            </SettingsCard>

            <SettingsCard id="phones" title="Your phones"
                          description="Phones signed in to the Playarr app. Each one asks to allow notifications, and can turn them off in its own Settings."
                          actions={
                              <Button size="sm" variant="flat" onPress={() => navigate("/server/devices")}
                                      startContent={<Icon icon="mdi:devices" width="16"/>}>All devices</Button>
                          }>
                {devices.isLoading ? <Loading/> : devices.error ? <Problem text={(devices.error as Error).message}/> : !phones.length ? (
                    <div className="flex flex-col items-center text-center gap-2 py-8 text-default-500">
                        <Icon icon="mdi:cellphone-off" width="36"/>
                        <p className="text-sm">No phone is signed in</p>
                        <p className="text-xs max-w-sm">Sign in to the Playarr app on your phone to get notifications there. Browsers don't get them.</p>
                    </div>
                ) : (
                    <SettingsList>
                        {phones.map(d => (
                            <div key={d.id} className="flex items-center gap-3 py-3">
                                <div className="w-10 h-10 rounded-lg bg-default-100 flex items-center justify-center shrink-0">
                                    <Icon icon={platformIcon(d.platform)} width="20" className="text-default-500"/>
                                </div>
                                <p className="min-w-0 flex-1 text-sm font-medium truncate">
                                    {d.name} <span className="text-default-500 font-normal">· {platformName(d.platform)}</span>
                                </p>
                            </div>
                        ))}
                    </SettingsList>
                )}
            </SettingsCard>
        </div>
    );
}
