// The languages to choose from, as two-letter codes with their names (the web
// asks the browser for the names; Hermes has no Intl.DisplayNames, so they are here).
const NAMES: Record<string, string> = {
    ar: "Arabic", bg: "Bulgarian", bn: "Bengali", bs: "Bosnian", ca: "Catalan", cs: "Czech", da: "Danish", de: "German", el: "Greek",
    en: "English", es: "Spanish", et: "Estonian", fa: "Persian", fi: "Finnish", fr: "French", he: "Hebrew", hi: "Hindi", hr: "Croatian",
    hu: "Hungarian", id: "Indonesian", is: "Icelandic", it: "Italian", ja: "Japanese", ko: "Korean", lt: "Lithuanian", lv: "Latvian",
    mk: "Macedonian", ms: "Malay", nl: "Dutch", no: "Norwegian", pl: "Polish", pt: "Portuguese", ro: "Romanian", ru: "Russian",
    sk: "Slovak", sl: "Slovenian", sq: "Albanian", sr: "Serbian", sv: "Swedish", ta: "Tamil", te: "Telugu", th: "Thai", tl: "Filipino",
    tr: "Turkish", uk: "Ukrainian", ur: "Urdu", vi: "Vietnamese", zh: "Chinese",
};

export const LANGUAGES = Object.entries(NAMES)
    .map(([value, label]) => ({value, label}))
    .sort((a, b) => a.label.localeCompare(b.label));

/** The first of these codes that can be chosen, or else the device's language, or English. */
export function knownLanguage(...codes: (string | null | undefined)[]): string {
    let device: string | undefined;
    try {
        device = Intl.DateTimeFormat().resolvedOptions().locale.split(/[-_]/)[0];
    } catch {
        device = undefined;
    }
    return [...codes, device].find((c): c is string => !!c && c in NAMES) ?? "en";
}
