// The web's colors and radii come from @playarr/theme, so a class such as
// bg-primary or rounded-large means the same thing here as on the web.
const {nativeTailwindPreset} = require("@playarr/theme/tailwind");

/** @type {import('tailwindcss').Config} */
module.exports = {
    darkMode: "class",
    content: [
        "./app/**/*.{ts,tsx}",
        "./src/**/*.{ts,tsx}",
        "../../packages/ui-native/src/**/*.{ts,tsx}",
        "../../packages/app-native/src/**/*.{ts,tsx}",
        "../../packages/player-native/src/**/*.{ts,tsx}",
    ],
    presets: [require("nativewind/preset"), nativeTailwindPreset],
};
