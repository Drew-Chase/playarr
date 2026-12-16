import {type MouseEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState} from "react";

/**
 * A card's ⋮ dropdown that also opens on right-click — at the cursor.
 *
 * Usage: `<Dropdown {...cardMenu.dropdownProps}>` on the existing ⋮ menu,
 * `onContextMenu={cardMenu.onContextMenu}` on the card root, and
 * `cardMenu.visibility` on the ⋮ wrapper so the button stays visible while open.
 *
 * Positioning: HeroUI binds `triggerRef` to the ⋮ button itself, so we hand it a
 * ref whose `current` resolves to a 0×0 fixed anchor at the cursor after a
 * right-click, or to the real button after a normal click. React Aria's overlay
 * positioning then flips/shifts the menu away from viewport edges and caps its
 * height; the classNames let that capped height scroll. At the cursor the menu
 * goes beside it, so a long one slides up to fit instead of being cut short.
 *
 * Shift + right-click falls through to the browser's own menu.
 */

let cursorAnchor: HTMLDivElement | null = null;

function placeCursorAnchor(x: number, y: number): HTMLDivElement
{
    if (!cursorAnchor || !cursorAnchor.isConnected)
    {
        cursorAnchor = document.createElement("div");
        cursorAnchor.setAttribute("aria-hidden", "true");
        cursorAnchor.style.cssText = "position:fixed;width:0;height:0;pointer-events:none;";
        document.body.appendChild(cursorAnchor);
    }
    cursorAnchor.style.left = `${x}px`;
    cursorAnchor.style.top = `${y}px`;
    return cursorAnchor;
}

type Mode = "button" | "cursor";

/*
 * Only one card menu may be open at a time. React Aria's outside-click handling
 * ignores right-clicks, so right-clicking another card (or anywhere else) would
 * otherwise leave the previous menu open. Track the open one here and close it
 * whenever another opens or the user right-clicks outside it.
 */
let closeActiveMenu: (() => void) | null = null;

function claimActiveMenu(close: () => void)
{
    if (closeActiveMenu && closeActiveMenu !== close) closeActiveMenu();
    closeActiveMenu = close;
}

function releaseActiveMenu(close: () => void)
{
    if (closeActiveMenu === close) closeActiveMenu = null;
}

// Any secondary-button press outside an open menu closes it. Runs in the capture
// phase, before the card's own contextmenu handler opens its menu.
if (typeof document !== "undefined")
{
    document.addEventListener("pointerdown", (e) =>
    {
        if (e.button !== 2 || !closeActiveMenu) return;
        if ((e.target as Element | null)?.closest?.("[role='menu']")) return;
        closeActiveMenu();
        closeActiveMenu = null;
    }, true);
}

export function useCardMenu(enabled = true)
{
    const [isOpen, setIsOpen] = useState(false);
    const [mode, setMode] = useState<Mode>("button");
    const modeRef = useRef<Mode>("button");
    const buttonRef = useRef<HTMLElement | null>(null);

    // Ref facade: writes (from HeroUI's trigger binding) store the button,
    // reads (for positioning / outside-click checks) depend on how it opened.
    const triggerRef = useMemo(() => ({
        get current(): HTMLElement | null
        {
            return modeRef.current === "cursor" && cursorAnchor ? cursorAnchor : buttonRef.current;
        },
        set current(el: HTMLElement | null)
        {
            buttonRef.current = el;
        },
    }) as RefObject<HTMLElement>, []);

    const close = useCallback(() => setIsOpen(false), []);
    useEffect(() =>
    {
        if (isOpen) claimActiveMenu(close);
        else releaseActiveMenu(close);
    }, [isOpen, close]);
    useEffect(() => () => releaseActiveMenu(close), [close]);

    const switchMode = (m: Mode) =>
    {
        modeRef.current = m;
        setMode(m);
    };

    const onContextMenu = useCallback((e: MouseEvent) =>
    {
        if (!enabled || e.shiftKey) return;
        e.preventDefault();
        e.stopPropagation();
        placeCursorAnchor(e.clientX, e.clientY);
        switchMode("cursor");
        setIsOpen(true);
    }, [enabled]);

    // Opening through the ⋮ trigger reports open=true here; right-click doesn't go through this
    const onOpenChange = useCallback((open: boolean) =>
    {
        if (open) switchMode("button");
        setIsOpen(open);
    }, []);

    const atCursor = mode === "cursor";

    return {
        isOpen,
        onContextMenu,
        visibility: isOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100",
        dropdownProps: {
            isOpen,
            onOpenChange,
            triggerRef,
            placement: atCursor ? "right-start" as const : "bottom-end" as const,
            offset: atCursor ? 2 : 6,
            shouldFlip: true,
            // .card-menu (index.css) carries the positioner's max-height down to the scrolling content
            classNames: {base: "card-menu"},
        },
    };
}
