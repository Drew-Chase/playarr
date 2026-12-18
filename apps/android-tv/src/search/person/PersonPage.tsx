// A cast or crew member on the TV, with the phone's and the web's data: the
// header (portrait, name, birth and age, biography), then rows: what of
// theirs is in your libraries, their movies, their shows, their work behind
// the camera (first for someone known for it), and photos. Rows sort by
// popularity or newest (the header's second button). A title opens its Plex
// page when Plex has it, else its TMDB page, where it can be requested.
import {useMemo, useState} from "react";
import {View} from "react-native";
import {
    age, type CreditSort, creditTitle, creditYear, formatDate, galleryImages, heroBackdrop, isAppearance, mergeCredits, type MergedCredit,
    sortCredits, type TmdbPerson, usePlexTmdbIndex, useRadarrMovies, useSonarrSeries,
} from "@playarr/core";
import {tv} from "@playarr/theme";
import {PosterCard} from "@playarr/ui-native";
import {plexKeyOf, tmdbArt} from "@playarr/app-native";
import {Page} from "../../Page";
import {WithMenu} from "../../menu";
import {Shelf, useTvNav} from "../../ui";
import {Biography} from "./Biography";
import {PersonHeader} from "./PersonHeader";
import {PhotoRow, PhotoViewer} from "./Photos";

const key = (c: MergedCredit) => `${c.media_type}-${c.id}`;

export function PersonPage({person}: { person: TmdbPerson }) {
    const nav = useTvNav();
    const {data: plexIndex} = usePlexTmdbIndex();
    const {data: radarr} = useRadarrMovies();
    const {data: sonarr} = useSonarrSeries();
    const [sort, setSort] = useState<CreditSort>("popular");
    const [bioOpen, setBioOpen] = useState(false);
    const [photo, setPhoto] = useState<number | null>(null);

    const acting = useMemo(() => mergeCredits(person.combined_credits?.cast ?? [], "character").filter(c => !isAppearance(c)), [person]);
    // Talk shows and award shows out of the crew too, as on the phone (and its count of titles)
    const crew = useMemo(() => mergeCredits(person.combined_credits?.crew ?? [], "job").filter(c => !isAppearance(c)), [person]);
    const images = useMemo(() => galleryImages(person), [person]);
    const radarrIds = useMemo(() => new Set(radarr?.map(m => m.tmdbId)), [radarr]);
    const sonarrIds = useMemo(() => new Set(sonarr?.map(s => s.tmdbId)), [sonarr]);

    const inPlex = (c: MergedCredit) => !!plexKeyOf(plexIndex, c.media_type, c.id);
    // Every title once (someone who acted in and directed a film has it in both lists)
    const allTitles = useMemo(() => {
        const byKey = new Map<string, MergedCredit>();
        [...acting, ...crew].forEach(c => {
            if (!byKey.has(key(c))) byKey.set(key(c), c);
        });
        return [...byKey.values()];
    }, [acting, crew]);
    const inLibrary = useMemo(() => sortCredits(allTitles.filter(c => !!plexKeyOf(plexIndex, c.media_type, c.id)), sort),
        [allTitles, plexIndex, sort]);
    const movies = useMemo(() => sortCredits(acting.filter(c => c.media_type === "movie"), sort), [acting, sort]);
    const shows = useMemo(() => sortCredits(acting.filter(c => c.media_type === "tv"), sort), [acting, sort]);
    const behind = useMemo(() => sortCredits(crew, sort), [crew, sort]);
    const crewFirst = !!person.known_for_department && person.known_for_department !== "Acting" && crew.length > 0;

    const card = (c: MergedCredit) => {
        const title = creditTitle(c);
        const status = inPlex(c) ? "In your library" : (c.media_type === "movie" ? radarrIds : sonarrIds).has(c.id) ? "Coming soon" : undefined;
        return (
            <WithMenu target={{kind: "tmdb", target: {type: c.media_type, id: c.id, title, poster: c.poster_path}}}>
                {menu => (
                    <PosterCard width={tv.card.poster} title={title} image={tmdbArt(c.poster_path)}
                                subtitle={[creditYear(c), status].filter(Boolean).join(" · ") || undefined} detail={c.roleLabel || undefined}
                                onPress={() => nav.tmdb(c.media_type, c.id, title)} {...menu}/>
                )}
            </WithMenu>
        );
    };
    const behindRow = <Shelf key="crew" title="Behind the camera" items={behind} keyOf={key} renderItem={card}/>;

    const years = age(person.birthday, person.deathday);
    const facts = [
        [formatDate(person.birthday), person.place_of_birth].filter(Boolean).join(", "),
        years != null ? (person.deathday ? `Died at ${years}` : `${years} years old`) : "",
    ].filter(Boolean);
    const backdrop = heroBackdrop(person);

    return (
        <Page bleed>
            <PersonHeader
                name={person.name}
                department={person.known_for_department}
                facts={facts}
                chips={[
                    {label: `${allTitles.length} titles`, icon: "mdi:filmstrip"},
                    ...inLibrary.length ? [{label: `${inLibrary.length} in your library`, icon: "mdi:check", primary: true}] : [],
                ]}
                biography={person.biography || undefined}
                portrait={person.profile_path ? tmdbArt(person.profile_path, "w342") : undefined}
                backdrop={backdrop ? tmdbArt(backdrop, "w1280") : undefined}
                actions={[
                    ...person.biography ? [{key: "bio", label: "Biography", icon: "mdi:text-long", onPress: () => setBioOpen(true)}] : [],
                    {
                        key: "sort", label: sort === "popular" ? "Sort: Most popular" : "Sort: Newest", icon: sort === "popular" ? "mdi:fire" : "mdi:calendar",
                        onPress: () => setSort(s => s === "popular" ? "newest" : "popular"),
                    },
                ]}/>
            <View style={{gap: tv.gap.row}}>
                <Shelf title="In your library" items={inLibrary} keyOf={key} renderItem={card}/>
                {crewFirst ? behindRow : null}
                <Shelf title="Movies" items={movies} keyOf={key} renderItem={card}/>
                <Shelf title="TV shows" items={shows} keyOf={key} renderItem={card}/>
                {crewFirst ? null : behindRow}
                {images.length > 1 ? <PhotoRow images={images} onPress={setPhoto}/> : null}
            </View>
            {person.biography ? <Biography name={person.name} text={person.biography} isOpen={bioOpen} onClose={() => setBioOpen(false)}/> : null}
            <PhotoViewer images={images} index={photo} onIndex={setPhoto} onClose={() => setPhoto(null)}/>
        </Page>
    );
}
