import { expect, mock, spyOn, test } from "bun:test";

import { RateLimitedQueue } from "@waslaeuftin/helpers/RateLimitedQueue";
import blind from "@waslaeuftin/tests/fixtures/blindMovieLabels.json";
import {
  decemberCast,
  decemberLabels,
} from "@waslaeuftin/tests/fixtures/decemberMovieLabels";
import labels from "@waslaeuftin/tests/fixtures/heldOutMovieLabels.json";
import winter from "@waslaeuftin/tests/fixtures/winterMovieLabels.json";

mock.module("@waslaeuftin/env", () => ({
  env: { TMDB_API_KEY: "offline", TMDB_MIN_CONFIDENCE_SCORE: 0.68 },
}));
const { TmdbMovieMatcher } =
  await import("@waslaeuftin/helpers/tmdb/TmdbMovieMatcher");

// Every query sees the same candidates, including the competing remakes.
// No label or target-derived evidence is passed to evaluate(). This measures
// ranking and abstention, not whether live TMDB search retrieves each film.
const candidates = labels.cases.flatMap((label) =>
  label.primaryMetadata
    ? [
        {
          id: label.expectedTmdbId,
          title: label.primaryMetadata.title,
          original_title: label.originalTitle,
          release_date: label.primaryMetadata.releaseDate,
        },
      ]
    : label.candidateEvidence.map((film) => ({
        id: film.tmdbId,
        title: film.title,
        original_title: film.originalTitle,
        release_date: `${film.productionYear}-01-01`,
      })),
);
candidates.push({
  id: 11252,
  title: "Psycho",
  original_title: "Psycho",
  release_date: "1998-12-04",
});

// TMDB film details and /titles pages, checked independently of the labels.
// Only return these when the matcher requests the corresponding evidence.
const directors = new Map([
  [962, "Charlie Chaplin"],
  [731243, "Randall MacLowry"],
  [1537491, "Mykhailo Belikov"],
  [1421309, "Greta Scarano"],
  [1493024, "Rocco Papaleo"],
]);
const runtimes = new Map([
  [1421309, 95],
  [1493024, 103],
]);
const alternateTitles = new Map([
  [12078, "Larks on a String"],
  [1517161, "Marianne Faithfull: Broken English"],
]);
const englishTitles = new Map([
  [12078, "Larks on a String"],
  [38442, "The Firemen's Ball"],
  [47852, "When the Cat Comes"],
]);

test.each([
  {
    name: "original",
    cases: labels.cases,
    candidates,
    size: 20,
    abstentions: 3,
  },
  {
    name: "December 2026",
    ...decemberLabels,
    size: 20,
    abstentions: 4,
  },
  {
    name: "Winter 2026/27",
    cases: winter.cases,
    candidates: winter.candidates,
    size: 100,
    abstentions: 16,
  },
  {
    name: "Blind holdout",
    cases: blind.cases,
    candidates: blind.candidates,
    size: 20,
    abstentions: 5,
  },
])(
  "offline catalogue benchmark: $name",
  async ({ name, cases, candidates, size, abstentions }) => {
    let excluded: number | null = null;
    const queue = spyOn(RateLimitedQueue.prototype, "run").mockImplementation(
      async <T>(fn: () => Promise<T>): Promise<T> => fn(),
    );
    const fetch = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (input: RequestInfo | URL) => {
          const url = new URL(String(input));
          const path = url.pathname;
          if (path.endsWith("/alternative_titles")) {
            const title = alternateTitles.get(Number(path.split("/")[3]));
            return Response.json({ titles: title ? [{ title }] : [] });
          }
          const details = path.match(/^\/3\/movie\/(\d+)$/);
          if (details) {
            const id = Number(details[1]);
            const cast = decemberCast.get(id) ?? [];
            const director = directors.get(id);
            return Response.json({
              runtime: runtimes.get(id),
              credits: {
                cast: cast.map((name) => ({ name })),
                crew: director ? [{ job: "Director", name: director }] : [],
              },
            });
          }
          if (path !== "/3/search/movie")
            throw new Error(`Unexpected lookup: ${path}`);
          return Response.json({
            results: candidates
              .filter((movie) => movie.id !== excluded)
              .map((movie) => ({
                ...movie,
                title:
                  url.searchParams.get("language") === "en-US"
                    ? (englishTitles.get(movie.id) ?? movie.title)
                    : movie.title,
                popularity: 1,
                poster_path: "/poster.jpg",
              })),
          });
        },
        { preconnect: globalThis.fetch.preconnect },
      ),
    );
    try {
      const matcher = new TmdbMovieMatcher();
      const wrong: string[] = [];
      const missed: string[] = [];
      let correctMatches = 0;
      let correctAbstentions = 0;
      for (const { title, expectedTmdbId } of cases) {
        const result = await matcher.evaluate(title);
        const actual = result.acceptedCandidate?.tmdbMovieId ?? null;
        if (actual !== null && actual !== expectedTmdbId) wrong.push(title);
        else if (actual !== null) correctMatches++;
        else if (expectedTmdbId === null) correctAbstentions++;
        else missed.push(title);
      }
      // A correct top result can hide an unsafe fallback when search misses
      // the film. Replay without that ID and without cached decisions.
      const substitutions: string[] = [];
      for (const { title, expectedTmdbId } of cases) {
        if (expectedTmdbId === null) continue;
        excluded = expectedTmdbId;
        const result = await new TmdbMovieMatcher().evaluate(title);
        if (result.acceptedCandidate) substitutions.push(title);
      }
      console.info(
        JSON.stringify({
          name,
          correctMatches,
          correctAbstentions,
          wrong,
          missed,
          substitutions,
        }),
      );
      expect(wrong).toEqual([]);
      expect(correctAbstentions).toBe(abstentions);
      expect(cases).toHaveLength(size);
      expect(missed).toEqual([]);
      expect(substitutions).toEqual([]);
    } finally {
      fetch.mockRestore();
      queue.mockRestore();
    }
  },
);
