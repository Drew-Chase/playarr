// Made-up titles for looking around before signing in (Home's rows and a
// sample library's grid), so the bar, focus memory and Back can be tried
// without a server.
export interface SampleMovie {
    id: string;
    title: string;
    year: number;
    progress?: number;
    watched?: boolean;
}

export interface SampleEpisode {
    id: string;
    show: string;
    season: number;
    episode: number;
    title: string;
    progress?: number;
}

export const SAMPLE_MOVIES: SampleMovie[] = [
    {id: "1", title: "The Long Night", year: 2024, progress: 0.42},
    {id: "2", title: "Harbor Lights", year: 2021, watched: true},
    {id: "3", title: "Northbound", year: 2019},
    {id: "4", title: "Paper Moons", year: 2023, progress: 0.8},
    {id: "5", title: "Glass Garden", year: 2022},
    {id: "6", title: "Quiet Hours", year: 2020},
    {id: "7", title: "Saltwater", year: 2018},
    {id: "8", title: "Second Light", year: 2017},
];

export const SAMPLE_EPISODES: SampleEpisode[] = [
    {id: "e1", show: "Quiet Coast", season: 1, episode: 2, title: "Low Tide", progress: 0.3},
    {id: "e2", show: "Signal Fire", season: 3, episode: 7, title: "Embers", progress: 0.65},
    {id: "e3", show: "The Orchard", season: 2, episode: 1, title: "Planting"},
    {id: "e4", show: "Night Shift", season: 1, episode: 9, title: "Overtime", progress: 0.1},
    {id: "e5", show: "Far Field", season: 4, episode: 3, title: "Fences"},
];

/** A library's worth of sample posters: the movies three times over, each with its own id. */
export const SAMPLE_LIBRARY: SampleMovie[] = [0, 1, 2].flatMap(n => SAMPLE_MOVIES.map(m => ({...m, id: `${m.id}-${n}`})));
