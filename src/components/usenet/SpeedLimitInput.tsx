import {Input, Select, SelectItem} from "@heroui/react";
import {useState} from "react";
import type {SpeedLimit} from "../../lib/usenet.ts";

/** A speed as MB/s or a share of the line. Empty or 0 means no limit. */
export default function SpeedLimitInput({value, onChange, label}: { value: SpeedLimit; onChange: (l: SpeedLimit) => void; label: string }) {
    // What was typed, so "0." on the way to "0.5" stays
    const [text, setText] = useState(value.value ? String(value.value) : "");
    const shown = (Number(text) || 0) === value.value ? text : String(value.value);
    return (
        <div className="flex gap-2">
            <Input size="sm" type="number" min={0} aria-label={label} placeholder="No limit" step="any" value={shown}
                   onValueChange={v => {
                       setText(v);
                       onChange({...value, value: Math.max(0, Math.min(Number(v) || 0, value.unit === "percent" ? 100 : 100_000))});
                   }}/>
            <Select size="sm" className="w-44 shrink-0" aria-label={`${label}: unit`} selectedKeys={[value.unit]}
                    onSelectionChange={k => {
                        const unit = Array.from(k)[0] as SpeedLimit["unit"] | undefined;
                        if (unit) onChange({unit, value: unit === "percent" ? Math.min(100, value.value) : value.value});
                    }}>
                <SelectItem key="mbs">MB/s</SelectItem>
                <SelectItem key="percent">% of the line</SelectItem>
            </Select>
        </div>
    );
}
