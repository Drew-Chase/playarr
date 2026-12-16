import {Button, Popover, PopoverContent, PopoverTrigger} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {format, isToday} from "date-fns";
import {useState} from "react";
import {useUsenetAction} from "../../hooks/useUsenet.ts";
import {limitLabel, type LimitStatus, scheduleLabel, type SpeedLimit, usenetApi} from "../../lib/usenet.ts";
import SpeedLimitInput from "./SpeedLimitInput.tsx";

/** The speed limit in force, a menu to change it, and what the schedule does next. */
export default function LimitControl({limit, canManage}: { limit: LimitStatus; canManage: boolean }) {
    const [open, setOpen] = useState(false);
    const [custom, setCustom] = useState<SpeedLimit>({value: 0, unit: "mbs"});
    const change = useUsenetAction((l: SpeedLimit) => usenetApi.setLimit(l));
    const label = limit.bytes ? limitLabel(limit) : "No limit";
    const apply = (l: SpeedLimit) => change.mutate(l, {onSuccess: () => setOpen(false)});
    const next = limit.next && (
        <span className="text-xs text-default-500">
            {scheduleLabel(limit.next.action, limit.next.limit)} {format(new Date(limit.next.at * 1000), isToday(new Date(limit.next.at * 1000)) ? "'at' HH:mm" : "EEE 'at' HH:mm")}
        </span>
    );
    if (!canManage) return <><span className="text-sm text-default-500">{label}</span>{next}</>;
    return (
        <>
            <Popover isOpen={open} placement="bottom-start" onOpenChange={o => {
                setOpen(o);
                if (o) setCustom({value: limit.bytes ? limit.value : 0, unit: limit.unit});
            }}>
                <PopoverTrigger>
                    <Button variant="flat" startContent={<Icon icon="mdi:speedometer" width="18"/>}>{label}</Button>
                </PopoverTrigger>
                <PopoverContent className="p-4 w-80 items-stretch gap-3">
                    <p className="text-sm font-semibold">Speed limit</p>
                    <div className="flex flex-wrap gap-1.5">
                        <Button size="sm" variant={limit.bytes ? "flat" : "solid"} color={limit.bytes ? "default" : "primary"}
                                onPress={() => apply({value: 0, unit: "mbs"})}>No limit</Button>
                        {limit.line_speed > 0 && [75, 50, 25, 10].map(p => {
                            const on = !!limit.bytes && limit.unit === "percent" && limit.value === p;
                            return <Button key={p} size="sm" className="min-w-14" variant={on ? "solid" : "flat"} color={on ? "primary" : "default"}
                                           onPress={() => apply({value: p, unit: "percent"})}>{p}%</Button>;
                        })}
                    </div>
                    <form className="flex flex-col gap-2" onSubmit={e => {
                        e.preventDefault();
                        apply(custom);
                    }}>
                        <SpeedLimitInput label="Custom limit" value={custom} onChange={setCustom}/>
                        <Button size="sm" type="submit" color="primary" isLoading={change.isPending}>Set limit</Button>
                    </form>
                    {limit.next && <p className="text-xs text-default-500">The schedule can still change it.</p>}
                </PopoverContent>
            </Popover>
            {next}
        </>
    );
}
