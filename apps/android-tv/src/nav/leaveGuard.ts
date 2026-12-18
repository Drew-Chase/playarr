// One screen at a time may hold unsaved edits that leaving it would drop (the
// hub's section with a SaveBar). The bar asks it before it goes to another
// destination, and Back from the bar before it goes Home: the screen may ask
// first ("Discard unsaved changes?") and call `proceed` once the person says so.

/** Returns true when it took over (it asks, and calls `proceed` itself if the person agrees). */
export type LeaveGuard = (proceed: () => void) => boolean;

let current: LeaveGuard | null = null;

/** Set while the screen has edits to lose; the returned function takes it away again. */
export function setLeaveGuard(guard: LeaveGuard): () => void {
    current = guard;
    return () => {
        if (current === guard) current = null;
    };
}

/** Leave, unless a screen with unsaved edits asks first (then it calls `proceed` itself). True when it asked. */
export function leaveOr(proceed: () => void): boolean {
    if (current?.(proceed)) return true;
    proceed();
    return false;
}
