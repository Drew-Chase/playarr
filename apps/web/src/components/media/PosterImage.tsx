import {useEffect, useState} from "react";
import {LogoFan} from "../Logo.tsx";

interface PosterFallbackProps
{
    /** Shown under the mark on portrait posters */
    title?: string;
    variant?: "poster" | "wide";
    className?: string;
}

/**
 * Placeholder artwork in the boot splash's style: dark with a green glow and the
 * fanned-cards mark. Fills its (relatively positioned) parent.
 */
export function PosterFallback({title, variant = "poster", className = ""}: PosterFallbackProps)
{
    const wide = variant === "wide";
    return (
        <div
            className={`absolute inset-0 flex flex-col items-center justify-center gap-[6%] p-3 text-center select-none ${className}`}
            style={{background: "radial-gradient(ellipse at 50% 42%, #10241b 0%, #09090b 70%)"}}
            aria-hidden="true"
        >
            <LogoFan style={{width: wide ? "16%" : "36%", minWidth: 28, maxWidth: 120}} className="opacity-90"/>
            {title && !wide && (
                <p className="text-[clamp(10px,7cqw,15px)] font-bold leading-tight text-white/85 line-clamp-3 max-w-[85%] [text-wrap:balance]">
                    {title}
                </p>
            )}
        </div>
    );
}

interface PosterImageProps
{
    src?: string | null;
    alt: string;
    className?: string;
    loading?: "lazy" | "eager";
    /** Title to print on the placeholder (portrait only); defaults to alt */
    title?: string;
    variant?: "poster" | "wide";
}

/** An <img> that swaps to the branded placeholder when there's no artwork or it fails to load. */
export default function PosterImage({src, alt, className = "object-cover w-full h-full", loading = "lazy", title, variant = "poster"}: PosterImageProps)
{
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [src]);

    if (!src || failed)
    {
        return (
            <div className="absolute inset-0 [container-type:inline-size]">
                <PosterFallback title={title ?? alt} variant={variant}/>
            </div>
        );
    }

    return <img src={src} alt={alt} className={className} loading={loading} onError={() => setFailed(true)}/>;
}
