// The filter rules of a library view without their controls, as the web's
// LibraryFilters and RuleRow use them: the filter catalog Plex reports for a
// library, the values of a tag field, a new rule, and a rule in words. Each
// app draws its own rule editor (the phone's sheets in
// apps/mobile/src/library/filters.tsx).
import {useQuery} from "@tanstack/react-query";
import {type FilterCatalog, smartApi, type SmartItemType, type SmartRule} from "@playarr/core";

/** Tags and Plex's own choice types (resolution, languages) have a list of values. */
export const hasValues = (type: string) => !["string", "integer", "date", "boolean"].includes(type);

/** Plex's operators read as words when the field is a date. */
export const DATE_OPS: Record<string, string> = {"<<=": "is before", ">>=": "is after", "=": "is", "!=": "is not"};

/** The operators of a field type when the catalog has none for it. */
export const FALLBACK_OPS = [{key: "=", title: "is"}, {key: "!=", title: "is not"}];

/** The operators a field type offers. */
export const opsFor = (catalog: FilterCatalog | undefined, type: string) => catalog?.operators[type] ?? FALLBACK_OPS;

/** An operator's name, in words for dates. */
export const opTitle = (type: string, o: { key: string; title: string }) => (type === "date" ? DATE_OPS[o.key] : undefined) ?? o.title;

export function useFilterCatalog(sectionId: string, itemType: SmartItemType, enabled = true) {
    return useQuery({
        queryKey: ["plex", "filter-catalog", sectionId, itemType],
        queryFn: () => smartApi.catalog(sectionId, itemType),
        enabled: enabled && !!sectionId,
        staleTime: 300_000,
    });
}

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

/** A new rule on the first field (genre when there is one). */
export function blankRule(catalog: FilterCatalog | undefined, preferGenre = false): SmartRule {
    const first = (preferGenre ? catalog?.fields.find(f => /(^|\.)genre$/.test(f.key)) : undefined) ?? catalog?.fields[0];
    return {field: first?.key ?? "", op: opsFor(catalog, first?.type ?? "")[0].key, value: ""};
}

/** A rule in words: "Genre is Comedy", "Not watched". */
export function useRuleLabel(rule: SmartRule, catalog: FilterCatalog | undefined, sectionId: string, itemType: SmartItemType) {
    const field = catalog?.fields.find(f => f.key === rule.field);
    const type = field?.type ?? "";
    const {data: values} = useFilterValues(sectionId, itemType, field && hasValues(type) ? rule.field : "");
    const name = field?.title ?? rule.field;
    if (type === "boolean") return (rule.op === "=") === (rule.value === "1") ? name : `Not ${name.toLowerCase()}`;
    const op = (type === "date" ? DATE_OPS[rule.op] : undefined) ?? catalog?.operators[type]?.find(o => o.key === rule.op)?.title ?? rule.op;
    let value = rule.value;
    // Plex hands out some values escaped, studios even twice
    try {
        value = decodeURIComponent(decodeURIComponent(value));
    } catch { /* show it as it is */ }
    value = values?.find(v => v.value === rule.value)?.title ?? value;
    return `${name} ${op} ${value}`;
}
