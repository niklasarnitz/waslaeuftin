import type { TmdbMovieDetailsResponse } from "@waslaeuftin/types/TmdbMovieDetailsResponse";
import type { MovieIdentityEvidence } from "@waslaeuftin/validators";
import { normalizeForComparison } from "@waslaeuftin/core";

// Compare complete names across family-name-first credits. Preserve every
// token; only catalogue disambiguators such as “(IV)” are not name parts.
const creditName = (name: string) =>
  normalizeForComparison(
    name.replace(/\s+\([IVX]+\)$/, "").replace(/['’]/g, ""),
  )
    .split(" ")
    .sort()
    .join(" ");

// These are corroborators, never search keys. Count distinct names, not
// repeated credits. A director writing their own script isn't a second person.
export const compareFilmCredits = (
  evidence: MovieIdentityEvidence,
  details: TmdbMovieDetailsResponse,
) => {
  const crew = details.credits?.crew ?? [];
  const directors = new Set(
    crew
      .filter((p) => p.job === "Director")
      .map((p) => normalizeForComparison(p.name)),
  );
  const cast = new Set(details.credits?.cast?.map((p) => creditName(p.name)));
  const directing = crew.filter(
    ({ job }) => job === "Director" || job === "Co-Director",
  );
  const credited = new Set(directing.map(({ name }) => creditName(name)));
  for (const name of credited) cast.delete(name);
  const listed = evidence.director?.split(/\s*[,;/]\s*/).map(creditName) ?? [];
  const writers = new Set(
    crew
      .filter((p) => p.job === "Writer" || p.job === "Screenplay")
      .map((p) => normalizeForComparison(p.name)),
  );
  const listedWriters = evidence.writers?.map(normalizeForComparison) ?? [];
  return {
    // A co-director may accompany a director, but cannot replace one.
    directingTeam:
      listed.every((name) => name && credited.has(name)) &&
      directing.some(
        ({ job, name }) =>
          job === "Director" && listed.includes(creditName(name)),
      ),
    castMatches: new Set(
      evidence.cast?.map(creditName).filter((name) => name && cast.has(name)),
    ).size,
    independentWriter:
      listedWriters.some((name) => name && !directors.has(name)) &&
      listedWriters.every((name) => writers.has(name)),
    localRelease:
      !!evidence.catalogReleaseDate &&
      details.release_dates?.results.some(
        (country) =>
          country.iso_3166_1 === (evidence.releaseMarket ?? "DE") &&
          country.release_dates.some(
            (release) =>
              release.release_date?.slice(0, 10) ===
              evidence.catalogReleaseDate,
          ),
      ),
  };
};

// Additional directing credits for a specific theatrical release, not aliases
// for another film by the same director.
export const publishedDirectingTeams = [
  {
    source: "https://www.visionkino.de/filmtipps/das-neinhorn",
    title: "Das Neinhorn",
    releaseDate: "2027-01-01",
    minutes: 72,
    directors: ["Marc-Uwe Kling", "Johannes Weiland", "Michael Sieber"],
  },
];

// Some providers flatten several roles into one director field. Account for
// every name in the listing instead of treating the first director as enough.
export const publishedCredits = [
  {
    source:
      "https://www.filmfest-muenchen.de/en/program/archive/film-archive/film?f=24&id=3500",
    aliasSource: "https://www.degeto.de/film/loriots-pappa-ante-portas",
    title: "Pappa ante portas",
    originalTitle: "Pappa ante portas",
    year: 1991,
    runtime: 89,
    director: "Loriot",
    names: ["Vicco von Bülow", "Renate Westphal-Lorenz"],
  },
  {
    source: "https://www.arte.tv/de/videos/131503-000-A/nurejew/",
    aliasSource: "https://sfdancefilmfest.org/fall-festival-2026/nureyev/",
    title: "Nurejew",
    originalTitle: "Nureyev",
    year: 2026,
    runtime: 122,
    director: "Myriam Hoyer",
    names: [
      "Myriam Hoyer",
      "Kirill Serebrennikov",
      "Yuri Possokhov",
      "Ilya Demutsky",
    ],
    recording: {
      date: "2026-03-21",
      company: "Staatsballett Berlin",
      choreographer: "Yuri Possokhov",
    },
  },
];

// Published programme durations, in minutes. Never substitute these for the
// cinema's show length. The matcher compares the feature separately.
export const festivalProgrammes = [
  {
    source: "https://pornfilmfestivalberlin.de/film-2026/autoeroticon/",
    label: "PFF26",
    title: "Autoeroticon",
    year: 2024,
    feature: 47,
    shorts: [4, 13],
  },
  {
    source: "https://pornfilmfestivalberlin.de/film-2026/mickey-richard/",
    label: "PFF26",
    title: "Mickey & Richard",
    year: 2026,
    feature: 70,
    shorts: [22.5],
  },
];

// The distributor uses the short and extended names for the same release.
// The matcher checks the release year, credits and duration before using it.
export const distributorTitles = [
  {
    sourceUrl: "https://filmperlen.com/filme/ueber-unterbiberger",
    title: "Über Unterbiberger - Vom Woid in die Welt",
    originalTitle: "Über Unterbiberger",
    director: "Matthias Ditscherlein",
    productionYear: 2025,
    runtimeMinutes: 92,
  },
];
