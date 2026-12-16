import {useEffect, useState} from "react";
import {Autocomplete, AutocompleteItem, Button, Input, Select, SelectItem} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQuery} from "@tanstack/react-query";
import {smartApi, type FilterField, type SmartItemType, type SmartRule} from "../../lib/smart.ts";

/** Tags and Plex's own choice types (resolution, languages) have a list of values. */
export const hasValues = (type: string) => !["string", "integer", "date", "boolean"].includes(type);

/** The values a library has for a tag field; pass an empty field to skip. */
export function useFilterValues(sectionId: string, itemType: SmartItemType, field: string) {
    return useQuery({
        queryKey: ["plex", "filter-values", sectionId, itemType, field],
        queryFn: () => smartApi.values(sectionId, itemType, field),
        enabled: !!field && !!sectionId,
        retry: false,
        staleTime: 300_000,
    });
}

/** Waits until `value` stops changing for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
    const [out, setOut] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setOut(value), ms);
        return () => clearTimeout(t);
    }, [value, ms]);
    return out;
}

/** Plex's operators read as words when the field is a date. */
export const DATE_OPS: Record<string, string> = {"<<=": "is before", ">>=": "is after", "=": "is", "!=": "is not"};

/** One filter rule: field, operator and a value control that fits the field. */
export default function RuleRow({rule, fields, operators, sectionId, itemType, onChange, onRemove}: {
    rule: SmartRule;
    fields: FilterField[];
    operators: Record<string, { key: string; title: string }[]>;
    sectionId: string;
    itemType: SmartItemType;
    onChange: (r: SmartRule) => void;
    onRemove: () => void;
}) {
    const field = fields.find(f => f.key === rule.field);
    const type = field?.type ?? "string";
    const ops = operators[type] ?? [{key: "=", title: "is"}, {key: "!=", title: "is not"}];
    const listed = hasValues(type);
    const {data: values, isLoading: valuesLoading} = useFilterValues(sectionId, itemType, listed ? rule.field : "");

    const valueControl = (() => {
        if (listed && (valuesLoading || values?.length)) {
            return (
                <Autocomplete aria-label="Value" size="sm" placeholder="Choose…" className="flex-1 min-w-40"
                              isLoading={valuesLoading} defaultItems={values ?? []}
                              selectedKey={rule.value || null}
                              onSelectionChange={k => onChange({...rule, value: k == null ? "" : String(k)})}>
                    {v => <AutocompleteItem key={v.value}>{v.title}</AutocompleteItem>}
                </Autocomplete>
            );
        }
        if (type === "boolean") {
            return (
                <Select aria-label="Value" size="sm" className="flex-1 min-w-40" selectedKeys={rule.value ? [rule.value] : []}
                        onSelectionChange={k => onChange({...rule, value: String([...k][0] ?? "")})}>
                    <SelectItem key="1">Yes</SelectItem>
                    <SelectItem key="0">No</SelectItem>
                </Select>
            );
        }
        return (
            <Input aria-label="Value" size="sm" className="flex-1 min-w-40" value={rule.value}
                   placeholder={type === "date" ? "2020-01-31, or -30d for the last 30 days" : type === "integer" ? "Number" : "Text"}
                   onValueChange={v => onChange({...rule, value: v})}/>
        );
    })();

    return (
        <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Field" size="sm" className="w-full sm:w-44" selectedKeys={rule.field ? [rule.field] : []}
                    onSelectionChange={k => {
                        const key = String([...k][0] ?? "");
                        const next = fields.find(f => f.key === key);
                        const firstOp = (operators[next?.type ?? ""] ?? [{key: "="}])[0].key;
                        onChange({field: key, op: firstOp, value: ""});
                    }}>
                {fields.map(f => <SelectItem key={f.key}>{f.title}</SelectItem>)}
            </Select>
            <Select aria-label="Operator" size="sm" className="w-36" selectedKeys={[rule.op]}
                    onSelectionChange={k => onChange({...rule, op: String([...k][0] ?? "=")})}>
                {ops.map(o => <SelectItem key={o.key}>{type === "date" ? DATE_OPS[o.key] ?? o.title : o.title}</SelectItem>)}
            </Select>
            {valueControl}
            <Button isIconOnly size="sm" variant="light" aria-label="Remove rule" onPress={onRemove}>
                <Icon icon="mdi:trash-can-outline" width="18" className="text-default-500"/>
            </Button>
        </div>
    );
}
