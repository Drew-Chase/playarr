/**
 * Coordinates dismissal of the boot splash (defined in index.html).
 *
 * The splash closes once the app has decided what to render AND every page that
 * asked to hold it has released its hold, e.g. Home waits for the hero carousel
 * and Continue Watching. Holds only matter during the initial load; once the
 * splash is gone they're no-ops.
 */

const holds = new Set<symbol>();
let appReady = false;

function maybeFinish()
{
    if (appReady && holds.size === 0) window.__playarrSplashDone?.();
}

export function isSplashVisible(): boolean
{
    return !!document.getElementById("boot-splash");
}

/**
 * Keep the splash up until the returned release function is called. Releases
 * automatically after `timeoutMs` so a slow backend can never trap the user.
 */
export function holdSplash(timeoutMs = 10_000): () => void
{
    if (!isSplashVisible()) return () => {};
    const id = Symbol("splash-hold");
    holds.add(id);
    const release = () =>
    {
        clearTimeout(timer);
        if (holds.delete(id)) maybeFinish();
    };
    const timer = setTimeout(release, timeoutMs);
    return release;
}

/** Called once the app knows what to render (auth/setup resolved). */
export function markAppReady()
{
    appReady = true;
    maybeFinish();
}

/** Resolves when the image at `src` has loaded (or failed), or after `timeoutMs`. */
export function preloadImage(src: string, timeoutMs = 6_000): Promise<void>
{
    return new Promise(resolve =>
    {
        const img = new Image();
        const done = () => resolve();
        img.onload = done;
        img.onerror = done;
        setTimeout(done, timeoutMs);
        img.src = src;
    });
}

/** Resolves once every visible <img> under `root` has finished loading (or failed), or after `timeoutMs`. */
export function waitForVisibleImages(root: Element | null, timeoutMs = 6_000): Promise<void>
{
    if (!root) return Promise.resolve();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pending = Array.from(root.querySelectorAll("img")).filter(img =>
    {
        if (img.complete) return false;
        const r = img.getBoundingClientRect();
        return r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh;
    });
    if (pending.length === 0) return Promise.resolve();
    return Promise.race([
        Promise.all(pending.map(img => new Promise<void>(resolve =>
        {
            img.addEventListener("load", () => resolve(), {once: true});
            img.addEventListener("error", () => resolve(), {once: true});
        }))).then(() => undefined),
        new Promise<void>(resolve => setTimeout(resolve, timeoutMs)),
    ]);
}
