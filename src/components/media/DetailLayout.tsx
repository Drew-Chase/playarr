import {type ReactNode, useRef, useState} from "react";
import {Link} from "react-router-dom";
import {BreadcrumbItem, Breadcrumbs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import TitleLogo from "./TitleLogo.tsx";

/**
 * Building blocks shared by the Plex detail page and the TMDB detail pages,
 * so a title looks the same whether or not it is in the library.
 */

/** Full-bleed background art behind the detail content. */
export function DetailHero({imageUrl}: { imageUrl?: string }) {
    return (
        <div className="relative w-full h-[50vh] -mt-16 min-h-[700px]">
            <div
                className="absolute inset-0 bg-cover bg-center"
                style={{backgroundImage: imageUrl ? `url(${imageUrl})` : undefined}}
            />
            <div className="absolute inset-x-0 top-0 h-48 hero-gradient-top"/>
            <div className="absolute inset-0 hero-gradient-bottom"/>
            <div className="absolute inset-0 hero-gradient-left opacity-40"/>
        </div>
    );
}

export interface Crumb {
    label: string;
    href?: string;
}

export function BreadcrumbTrail({crumbs}: { crumbs: Crumb[] }) {
    if (crumbs.length === 0) return null;

    return (
        <Breadcrumbs size="lg" className="mb-4" classNames={{list: "gap-1"}}>
            {crumbs.map((crumb, i) => (
                <BreadcrumbItem key={i} isCurrent={!crumb.href} classNames={{item: "text-white/90 data-[current=true]:text-white data-[current=true]:font-bold"}}>
                    {/* HeroUI renders `href` as a raw <a>, which bypasses the router and forces a full reload.
                        A react-router Link keeps left-click client-side while middle-click still opens a new tab. */}
                    {crumb.href ? <Link to={crumb.href} className="hover:underline">{crumb.label}</Link> : crumb.label}
                </BreadcrumbItem>
            ))}
        </Breadcrumbs>
    );
}

/** Title as a clear logo when one exists, otherwise as text. */
export function DetailTitle({title, logoUrl}: { title: string; logoUrl?: string | null }) {
    if (logoUrl) {
        return <TitleLogo title={title} logoUrl={logoUrl} textClassName="text-3xl md:text-4xl font-bold" heightClassName="h-20 md:h-28"/>;
    }
    return <h1 className="text-3xl md:text-4xl font-bold mb-3">{title}</h1>;
}

/** "2024 | 2h 5m | ★ 7.9/10" style line under the title. */
export function MetaLine({parts, rating, children}: { parts: ReactNode[]; rating?: number; children?: ReactNode }) {
    return (
        <div className="flex flex-wrap items-center gap-2 mb-4 text-default-800">
            {parts.map((part, i) => (
                <span key={i} className="flex items-center gap-2">
                    {i > 0 && <span className="text-default-500">|</span>}
                    {part}
                </span>
            ))}
            {!!rating && (
                <span className="flex items-center gap-1 ml-1">
                    {parts.length > 0 && <span className="text-default-300">|</span>}
                    <Icon icon="mdi:star" width="14" className="text-yellow-500"/>
                    {rating.toFixed(1)}/10
                </span>
            )}
            {children}
        </div>
    );
}

/** Summary clamped to three lines, with Read more for long text. */
export function Summary({text}: { text?: string }) {
    const [expanded, setExpanded] = useState(false);
    if (!text) return null;

    return (
        <div className="max-w-2xl">
            <p className={`text-sm text-default-700 leading-relaxed ${expanded ? "" : "line-clamp-3"}`}>
                {text}
            </p>
            {text.length > 200 && (
                <button
                    onClick={() => setExpanded(!expanded)}
                    className="text-xs text-primary hover:text-primary/80 mt-1 transition-colors"
                >
                    {expanded ? "Show less" : "Read more"}
                </button>
            )}
        </div>
    );
}

/** Poster without a play overlay, for titles that aren't in Plex. */
export function DetailPoster({src, alt}: { src?: string; alt: string }) {
    return (
        <div className="shrink-0">
            {src ? (
                <img src={src} alt={alt} className="h-[600px] object-cover rounded-lg shadow-2xl"/>
            ) : (
                <div className="h-[600px] w-[400px] rounded-lg bg-content2 flex items-center justify-center shadow-2xl">
                    <Icon icon="mdi:image-off-outline" width="64" className="text-default-400"/>
                </div>
            )}
        </div>
    );
}

export interface CastPerson {
    key: string;
    name: string;
    role?: string;
    imageUrl?: string;
    /** Profile page for this person; makes the face clickable. */
    href?: string;
}

function CastFace({person}: { person: CastPerson }) {
    const body = (
        <>
            <div className="relative w-[120px] h-[120px] mx-auto">
                <div className="w-full h-full rounded-full overflow-hidden bg-content2 shadow-card">
                    {person.imageUrl ? (
                        <img
                            src={person.imageUrl}
                            alt={person.name}
                            className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover/person:scale-110"
                            loading="lazy"
                        />
                    ) : (
                        <div className="w-full h-full flex items-center justify-center">
                            <Icon icon="mdi:account" width="48" className="text-default-400"/>
                        </div>
                    )}
                </div>
                {person.href && (
                    <div className="absolute inset-0 rounded-full ring-0 ring-primary/80 ring-offset-0 ring-offset-background transition-all duration-200 group-hover/person:ring-2 group-hover/person:ring-offset-2 group-focus-visible/person:ring-2"/>
                )}
            </div>
            <p className={`text-sm font-medium mt-2 truncate transition-colors ${person.href ? "group-hover/person:text-primary" : ""}`}>{person.name}</p>
            {person.role && <p className="text-xs text-default-400 truncate">{person.role}</p>}
        </>
    );

    if (!person.href) {
        return <div className="flex-shrink-0 w-[120px] text-center">{body}</div>;
    }

    return (
        <Link
            to={person.href}
            className="group/person flex-shrink-0 w-[120px] pt-1 text-center outline-none transition-transform duration-200 hover:-translate-y-1 active:scale-[0.97]"
            aria-label={`${person.name}${person.role ? `, ${person.role}` : ""}: view profile`}
        >
            {body}
        </Link>
    );
}

/** Horizontally scrolling row of cast members with round photos. */
export function CastRow({people}: { people: CastPerson[] }) {
    const scrollRef = useRef<HTMLDivElement>(null);

    if (people.length === 0) return null;

    const scroll = (direction: "left" | "right") => {
        if (!scrollRef.current) return;
        const amount = scrollRef.current.clientWidth * 0.8;
        scrollRef.current.scrollBy({left: direction === "left" ? -amount : amount, behavior: "smooth"});
    };

    return (
        <section className="mt-10">
            <h2 className="text-xl font-semibold mb-4">Cast & Crew</h2>
            <div className="relative group/cast">
                <button
                    onClick={() => scroll("left")}
                    aria-label="Scroll cast left"
                    className="absolute -left-4 top-1/3 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover/cast:opacity-100 transition-opacity hover:bg-black/80"
                >
                    <Icon icon="mdi:chevron-left" width="28" className="text-white"/>
                </button>

                <div ref={scrollRef} className="flex gap-5 overflow-x-auto pb-2 px-1 -mx-1" style={{scrollbarWidth: "none"}}>
                    {people.map((person) => <CastFace key={person.key} person={person}/>)}
                </div>

                <button
                    onClick={() => scroll("right")}
                    aria-label="Scroll cast right"
                    className="absolute -right-4 top-1/3 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover/cast:opacity-100 transition-opacity hover:bg-black/80"
                >
                    <Icon icon="mdi:chevron-right" width="28" className="text-white"/>
                </button>
            </div>
        </section>
    );
}
