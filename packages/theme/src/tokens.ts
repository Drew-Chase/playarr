// Playarr's look as plain values, for every app. The web UI builds its
// Tailwind and HeroUI theme from these (apps/web/tailwind.config.js); the
// native apps style their components with them. Change the look here.
// Only the dark theme exists.

/** A color with the color of text drawn on it. */
export interface Swatch {
    DEFAULT: string;
    foreground: string;
}

/** A 50 (darkest) to 900 (lightest) scale, as HeroUI's dark theme runs. */
export interface Scale extends Swatch {
    50: string;
    100: string;
    200: string;
    300: string;
    400: string;
    500: string;
    600: string;
    700: string;
    800: string;
    900: string;
}

/** The brand green. */
export const primary: Swatch = {DEFAULT: "#1ce783", foreground: "#000"};

export const colors = {
    primary,
    secondary: {DEFAULT: "#eaeaea", foreground: "#000"} satisfies Swatch,
    /** Keyboard and TV focus rings: brand green, not HeroUI's default blue. */
    focus: "#1ce783",
    background: "#09090b",
    foreground: "#f5f5f7",
    /** Surfaces, from the page up: cards, raised cards, inputs, popovers. */
    content1: "#131316",
    content2: "#1b1b20",
    content3: "#25252c",
    content4: "#30303a",
    divider: "rgba(255, 255, 255, 0.08)",
    /**
     * Neutral greys, dark to light. The mid and upper steps are lifted so
     * secondary text (400/500) clears WCAG AA on content1.
     */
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
    } satisfies Scale,
    // HeroUI's own dark status colors, which the web uses unchanged.
    success: {DEFAULT: "#17c964", foreground: "#000"} satisfies Swatch,
    warning: {DEFAULT: "#f5a524", foreground: "#000"} satisfies Swatch,
    danger: {DEFAULT: "#f31260", foreground: "#ffffff"} satisfies Swatch,
} as const;

/** The two lines of a chart (the web's --s1 and --s2 in dark mode). */
export const series = ["#338ced", "#e76624"] as const;

/** Corner radii in pixels: HeroUI's small, medium and large. */
export const radius = {small: 8, medium: 12, large: 16, full: 9999} as const;

/** How faded disabled controls are. */
export const disabledOpacity = 0.3;

/** Tailwind's spacing: `space(4)` is 16 pixels, like `p-4`. */
export const space = (steps: number) => steps * 4;

export const fonts = {
    /** The UI's typeface. Apps bundle it; the web loads it with the page. */
    sans: "Plus Jakarta Sans",
    /** What the web falls back to while it loads, or without it. */
    fallback: ["Inter", "system-ui", "sans-serif"],
} as const;

/** Font size and line height in pixels, by Tailwind's names. */
export const text = {
    xs: {size: 12, lineHeight: 16},
    sm: {size: 14, lineHeight: 20},
    base: {size: 16, lineHeight: 24},
    lg: {size: 18, lineHeight: 28},
    xl: {size: 20, lineHeight: 28},
    "2xl": {size: 24, lineHeight: 32},
    "3xl": {size: 30, lineHeight: 36},
    "4xl": {size: 36, lineHeight: 40},
} as const;

export const weights = {regular: "400", medium: "500", semibold: "600", bold: "700", extrabold: "800"} as const;

/** How a focused element looks on a TV: a green ring and a slight lift. */
export const tvFocus = {ringColor: colors.focus, ringWidth: 3, scale: 1.06, durationMs: 150} as const;

/**
 * Ten-foot sizes for the TV app, in dp (a 1080p TV lays out 960×540 dp, so
 * 1 dp is 2 pixels). Text, buttons and the first card of every row start
 * inside `safe`; backgrounds and art run to the screen's edge.
 */
export const tv = {
    /** 5% overscan: the part of the picture some TVs crop. */
    safe: {horizontal: 48, vertical: 27},
    /** Size and line height. Nothing a viewer must read goes below `meta`. */
    text: {
        display: {size: 40, lineHeight: 44},
        h1: {size: 28, lineHeight: 34},
        h2: {size: 20, lineHeight: 26},
        body: {size: 16, lineHeight: 24},
        meta: {size: 14, lineHeight: 20},
    },
    /** Card widths, read from across a living room: about 4.9 posters or 2.8 landscape cards fit across the safe area. */
    card: {poster: 176, landscape: 312, person: 136},
    /** Space between cards in a row, between rows, and from a row's title to its cards. */
    gap: {card: 16, row: 24, title: 8},
    /**
     * Room kept above and below a row's cards, which a horizontal list clips
     * to. The lift grows with the card's height: a poster card is about 350 dp
     * tall (255 of art and three lines of text), so 1.06 lifts it about 11 dp
     * each way, and the focus glow (8 dp blur) reaches about 8 past that.
     */
    rowPadding: 22,
    /**
     * The top bar, as on the web: `height` holds its pills and buttons with
     * room for their lift, and `top` is where a screen's content starts under
     * it (safe.vertical + height + 12 of air).
     */
    nav: {height: 48, top: 87},
    /** Side panels and centred dialogs. */
    panel: {width: 400},
    dialog: {maxWidth: 560},
} as const;

/** The options the web passes to HeroUI's Tailwind plugin. */
export function herouiOptions() {
    const px = (n: number) => `${n}px`;
    const {success: _s, warning: _w, danger: _d, ...themed} = colors;
    return {
        layout: {
            disabledOpacity: String(disabledOpacity),
            radius: {small: px(radius.small), medium: px(radius.medium), large: px(radius.large)},
        },
        // The status colors are HeroUI's defaults already; only what differs is set.
        themes: {dark: {colors: themed}},
    };
}

/** Tailwind's `fontFamily.sans` for the web. */
export const webFontStack = [`"${fonts.sans}"`, ...fonts.fallback];

