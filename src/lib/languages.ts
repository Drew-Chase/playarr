const CODES = [
    "ar", "bg", "bn", "bs", "ca", "cs", "da", "de", "el", "en", "es", "et", "fa", "fi", "fr", "he", "hi", "hr", "hu", "id", "is", "it", "ja",
    "ko", "lt", "lv", "mk", "ms", "nl", "no", "pl", "pt", "ro", "ru", "sk", "sl", "sq", "sr", "sv", "ta", "te", "th", "tl", "tr", "uk", "ur", "vi", "zh",
];

const names = new Intl.DisplayNames(undefined, {type: "language"});

/** Languages to choose from, as two-letter codes with their names. */
export const LANGUAGES = CODES
    .map(value => ({value, label: names.of(value) ?? value}))
    .sort((a, b) => a.label.localeCompare(b.label));

/** The first of these codes that can be chosen, or else the browser's language. */
export function knownLanguage(...codes: (string | null | undefined)[]): string {
    return [...codes, navigator.language.split("-")[0]].find((c): c is string => !!c && CODES.includes(c)) ?? "en";
}
