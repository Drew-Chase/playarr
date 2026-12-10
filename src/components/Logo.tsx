import type React from "react";

interface LogoMarkProps
{
    size?: number;
    className?: string;
}

/** The three fanned cards of the mark, without the dark tile. */
function FanShapes()
{
    return (
        <>
            <rect x="20" y="14" width="24" height="34" rx="5" fill="none" stroke="#1ce783" strokeOpacity=".4" strokeWidth="2.2" transform="rotate(-18 32 54)"/>
            <rect x="20" y="14" width="24" height="34" rx="5" fill="none" stroke="#1ce783" strokeOpacity=".7" strokeWidth="2.2" transform="rotate(-6 32 54)"/>
            <g transform="rotate(6 32 54)">
                <rect x="20" y="14" width="24" height="34" rx="5" fill="#1ce783"/>
                <path d="M29 26 37 31 29 36Z" fill="#0e0e12" stroke="#0e0e12" strokeWidth="2.5" strokeLinejoin="round"/>
            </g>
        </>
    );
}

/** Playarr mark: a fan of posters, the front one a play button; the back two are outlines. */
export function LogoMark({size = 32, className}: LogoMarkProps)
{
    return (
        <svg viewBox="0 0 64 64" width={size} height={size} className={className} aria-hidden="true">
            <rect width="64" height="64" rx="16" fill="#0e0e12"/>
            <FanShapes/>
        </svg>
    );
}

/** Just the fan, cropped tight, for placing on other backgrounds (e.g. placeholder posters). */
export function LogoFan({className, style}: { className?: string; style?: React.CSSProperties })
{
    return (
        <svg viewBox="9 7 46 50" className={className} style={style} aria-hidden="true">
            <FanShapes/>
        </svg>
    );
}

interface LogoProps
{
    size?: number;
    className?: string;
    showWordmark?: boolean;
}

/** Mark + wordmark lockup. */
export default function Logo({size = 30, className = "", showWordmark = true}: LogoProps)
{
    return (
        <span className={`inline-flex items-center gap-2.5 ${className}`}>
            <LogoMark size={size} className="rounded-[25%] ring-1 ring-white/10 shadow-[0_4px_14px_-4px_rgba(28,231,131,0.45)]"/>
            {showWordmark && (
                <span className="font-extrabold tracking-tight text-white" style={{fontSize: size * 0.62}}>
                    Play<span className="text-primary">arr</span>
                </span>
            )}
        </span>
    );
}
