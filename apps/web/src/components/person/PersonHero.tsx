import {motion, type Variants} from "framer-motion";
import {Button, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {DetailHero, Summary} from "../media/DetailLayout.tsx";
import {tmdbImage} from "../../lib/utils.ts";
import {age, formatDate, heroBackdrop} from "../../lib/person.ts";
import type {TmdbPerson} from "../../lib/types.ts";

const container: Variants = {
    hidden: {},
    show: {transition: {staggerChildren: 0.07, delayChildren: 0.15}},
};

const rise: Variants = {
    hidden: {opacity: 0, y: 16},
    show: {opacity: 1, y: 0, transition: {duration: 0.5, ease: [0.22, 1, 0.36, 1]}},
};

interface PersonHeroProps {
    person: TmdbPerson;
    titleCount: number;
    libraryCount: number;
}

function SocialLinks({person}: { person: TmdbPerson }) {
    const ids = person.external_ids ?? {};
    const links = [
        ids.imdb_id && {label: "IMDb", icon: "mdi:movie-open-star-outline", href: `https://www.imdb.com/name/${ids.imdb_id}`},
        ids.instagram_id && {label: "Instagram", icon: "mdi:instagram", href: `https://www.instagram.com/${ids.instagram_id}`},
        ids.twitter_id && {label: "X", icon: "mdi:twitter", href: `https://x.com/${ids.twitter_id}`},
        person.homepage && {label: "Website", icon: "mdi:web", href: person.homepage},
        {label: "TMDB", icon: "mdi:information-outline", href: `https://www.themoviedb.org/person/${person.id}`},
    ].filter(Boolean) as { label: string; icon: string; href: string }[];

    return (
        <div className="flex flex-wrap gap-2">
            {links.map(link => (
                <Tooltip key={link.label} content={link.label} delay={300} closeDelay={0}>
                    <Button
                        as="a"
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        isIconOnly
                        variant="ghost"
                        radius="full"
                        aria-label={link.label}
                        className="border-2 border-white/20 hover:border-white/90 data-[hover=true]:bg-white/10"
                    >
                        <Icon icon={link.icon} width="20"/>
                    </Button>
                </Tooltip>
            ))}
        </div>
    );
}

/** Portrait, name, facts and bio over the backdrop of the person's best-known role. */
export default function PersonHero({person, titleCount, libraryCount}: PersonHeroProps) {
    const backdrop = heroBackdrop(person);
    const years = age(person.birthday, person.deathday);
    const born = formatDate(person.birthday);
    const died = formatDate(person.deathday);

    const facts: string[] = [];
    if (born) facts.push(`Born ${born}${years !== null && !died ? ` (${years})` : ""}`);
    if (died) facts.push(`Died ${died}${years !== null ? ` (aged ${years})` : ""}`);
    if (person.place_of_birth) facts.push(person.place_of_birth);

    return (
        <>
            {backdrop ? (
                <DetailHero imageUrl={tmdbImage(backdrop, "original")}/>
            ) : (
                <div className="relative w-full h-[50vh] -mt-16 min-h-[700px] overflow-hidden">
                    {person.profile_path && (
                        <div
                            className="absolute inset-0 bg-cover bg-center scale-125 blur-3xl opacity-40"
                            style={{backgroundImage: `url(${tmdbImage(person.profile_path, "w500")})`}}
                        />
                    )}
                    <div className="absolute inset-0 hero-gradient-bottom"/>
                </div>
            )}

            <div className="relative z-10 -mt-96 px-6 md:px-12 lg:px-16">
                <div className="flex flex-col md:flex-row gap-8 md:gap-10">
                    <motion.div
                        initial={{opacity: 0, scale: 0.94, filter: "blur(8px)"}}
                        animate={{opacity: 1, scale: 1, filter: "blur(0px)"}}
                        transition={{duration: 0.6, ease: [0.22, 1, 0.36, 1]}}
                        className="shrink-0 self-center md:self-start"
                    >
                        <div className="relative w-[220px] md:w-[300px] aspect-[2/3] rounded-2xl overflow-hidden bg-content2 shadow-2xl ring-1 ring-white/10">
                            {person.profile_path ? (
                                <img
                                    src={tmdbImage(person.profile_path, "h632")}
                                    alt={person.name}
                                    className="w-full h-full object-cover"
                                />
                            ) : (
                                <div className="w-full h-full flex items-center justify-center">
                                    <Icon icon="mdi:account" width="96" className="text-default-400"/>
                                </div>
                            )}
                        </div>
                    </motion.div>

                    <motion.div variants={container} initial="hidden" animate="show" className="flex-1 min-w-0 pt-2 md:pt-16">
                        {person.known_for_department && (
                            <motion.p variants={rise} className="text-xs font-bold uppercase tracking-[0.2em] text-primary mb-2">
                                {person.known_for_department}
                            </motion.p>
                        )}
                        <motion.h1 variants={rise} className="text-4xl md:text-6xl font-bold tracking-tight mb-4 [text-wrap:balance]">
                            {person.name}
                        </motion.h1>

                        {facts.length > 0 && (
                            <motion.div variants={rise} className="flex flex-wrap items-center gap-2 mb-4 text-default-800">
                                {facts.map((fact, i) => (
                                    <span key={i} className="flex items-center gap-2">
                                        {i > 0 && <span className="text-default-500">|</span>}
                                        {fact}
                                    </span>
                                ))}
                            </motion.div>
                        )}

                        <motion.div variants={rise} className="flex flex-wrap gap-2 mb-5">
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 backdrop-blur-md px-3 py-1 text-xs font-semibold">
                                <Icon icon="mdi:filmstrip" width="14"/>
                                {titleCount} title{titleCount !== 1 ? "s" : ""}
                            </span>
                            {libraryCount > 0 && (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 text-primary px-3 py-1 text-xs font-semibold ring-1 ring-primary/30">
                                    <Icon icon="mdi:check-circle" width="14"/>
                                    {libraryCount} in your library
                                </span>
                            )}
                        </motion.div>

                        <motion.div variants={rise} className="mb-6">
                            {person.biography
                                ? <Summary text={person.biography}/>
                                : <p className="text-sm text-default-500 italic">No biography available.</p>}
                        </motion.div>

                        <motion.div variants={rise}>
                            <SocialLinks person={person}/>
                        </motion.div>
                    </motion.div>
                </div>
            </div>
        </>
    );
}
