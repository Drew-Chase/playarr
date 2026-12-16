// A Tailwind preset with Playarr's colors and radii as plain class names, for
// the native apps (NativeWind). The web gets the same values through HeroUI's
// plugin instead (herouiOptions), so classes like bg-content1, text-primary,
// bg-default-100 and rounded-medium mean the same thing in both.
import {colors, fonts, radius} from "./tokens.ts";

const {default: neutral, primary, secondary, success, warning, danger, ...plain} = colors;

const swatch = (s: { DEFAULT: string; foreground: string }) => ({DEFAULT: s.DEFAULT, foreground: s.foreground});

export const nativeTailwindPreset = {
    theme: {
        extend: {
            colors: {
                ...plain,
                default: neutral,
                primary: swatch(primary),
                secondary: swatch(secondary),
                success: swatch(success),
                warning: swatch(warning),
                danger: swatch(danger),
            },
            borderRadius: {
                small: `${radius.small}px`,
                medium: `${radius.medium}px`,
                large: `${radius.large}px`,
            },
            fontFamily: {sans: [fonts.sans]},
        },
    },
};
