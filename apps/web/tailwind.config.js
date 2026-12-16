import {heroui} from "@heroui/react";
import {herouiOptions, webFontStack} from "@playarr/theme";

/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
        // Hoisted layout (npm, or pnpm with publicHoistPattern)
        "./node_modules/@heroui/theme/dist/**/*.{js,ts,jsx,tsx}",
        "../../node_modules/@heroui/theme/dist/**/*.{js,ts,jsx,tsx}",
        // pnpm's default isolated layout — @heroui/theme is a transitive dep of
        // @heroui/react and is not linked into node_modules/@heroui directly.
        // Without this glob, none of HeroUI's variant classes get generated.
        // In the pnpm workspace the store sits at the repository root.
        "../../node_modules/.pnpm/@heroui+theme@*/node_modules/@heroui/theme/dist/**/*.{js,ts,jsx,tsx}"
    ],
    theme: {
        fontFamily: {
            sans: webFontStack,
        },
        extend: {
            boxShadow: {
                "card": "0 1px 0 0 rgb(255 255 255 / 0.04) inset, 0 8px 24px -12px rgb(0 0 0 / 0.6)",
                "glow": "0 0 0 1px hsl(var(--heroui-primary) / 0.35), 0 12px 32px -12px hsl(var(--heroui-primary) / 0.45)",
            },
        },
    },
    darkMode: "class",
    // Colors, radii and the disabled look come from @playarr/theme, shared with the apps.
    plugins: [heroui(herouiOptions())]
}
