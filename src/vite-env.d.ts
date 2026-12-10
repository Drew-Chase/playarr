/// <reference types="vite/client" />

interface Window {
    /** Finishes and removes the boot splash defined in index.html */
    __playarrSplashDone?: () => void;
}
