import {heroui} from "@heroui/react";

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
            sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        },
        extend: {
            boxShadow: {
                "card": "0 1px 0 0 rgb(255 255 255 / 0.04) inset, 0 8px 24px -12px rgb(0 0 0 / 0.6)",
                "glow": "0 0 0 1px hsl(var(--heroui-primary) / 0.35), 0 12px 32px -12px hsl(var(--heroui-primary) / 0.45)",
            },
        },
    },
    darkMode: "class",
    plugins: [heroui({
        layout: {
            disabledOpacity: "0.3", // opacity-[0.3]
            radius: {
                small: "8px", // rounded-small
                medium: "12px", // rounded-medium
                large: "16px", // rounded-large
            },
        },
        themes: {
            dark: {
                colors: {
                    primary: {
                        DEFAULT: "#1ce783",
                        foreground: "#000",
                    },
                    secondary: {
                        DEFAULT: "#eaeaea",
                        foreground: "#000"
                    },
                    // Keyboard focus rings app-wide: brand green instead of HeroUI's default blue
                    focus: "#1ce783",
                    background: "#09090b",
                    foreground: "#f5f5f7",
                    content1: "#131316",
                    content2: "#1b1b20",
                    content3: "#25252c",
                    content4: "#30303a",
                    divider: "rgba(255, 255, 255, 0.08)",
                    // Dark scale runs dark → light. Lifted the mid/upper steps so
                    // secondary text (default-400/500) clears WCAG AA on content1.
                    default: {
                        50: "#16161a",
                        100: "#222228",
                        200: "#2e2e36",
                        300: "#4a4a55",
                        400: "#8e8e9a",
                        500: "#a8a8b3",
                        600: "#c2c2cb",
                        700: "#d6d6dd",
                        800: "#e8e8ed",
                        900: "#f7f7f9",
                        DEFAULT: "#2e2e36",
                        foreground: "#f5f5f7",
                    },
                }
            },
        }
    })]
}
