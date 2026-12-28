import { expect, test } from "bun:test";

import type { Category } from "@waslaeuftin/helpers/discovery";
import { scheduleDateKey } from "@waslaeuftin/core/date";
import {
  discoveryPicks,
  discoveryTimeZone,
  recommendations,
} from "@waslaeuftin/helpers/discovery";
import {
  discoveryGenres,
  discoveryLabel,
} from "@waslaeuftin/helpers/discoveryLanguage";

const now = new Date("2026-12-28T12:00Z");
const slot = {
  cinemaId: 1,
  cinemaName: "Central",
  city: "Wien",
  slug: "wien",
  region: "AT",
  movieId: 42,
  dateTime: new Date("2026-12-28T18:00Z"),
  rawMovieName: "Testfilm",
  labels: ["Englisch"],
  recent: true,
};
const film = {
  movieId: 42,
  name: slot.rawMovieName,
  coverUrl: null,
  tmdbId: null,
  genres: null,
  runtime: null,
  releaseDate: null,
  releases: [{ region: "DE", day: "2026-12-30" }],
  prior: [3],
  slots: [slot],
};

function picks(
  slots: (typeof slot)[],
  category: Category,
  excluded: number[] = [],
) {
  return discoveryPicks(
    [{ ...film, slots }],
    { pinnedIds: [2], language: "en", format: "IMAX" },
    new Set(excluded),
    category,
    now,
  );
}

test("a sold-out pin loses to a bookable alternative; preferences never span screenings", () => {
  const slots = [
    slot,
    { ...slot, labels: ["IMAX"], dateTime: new Date("2026-12-28T20:00Z") },
    { ...slot, cinemaId: 2, labels: ["Ausverkauft"] },
    { ...slot, cinemaId: 2, dateTime: now },
  ];
  expect(picks(slots, "Alle")[0]?.best.reasons).toEqual(["Englisch"]);
  expect(
    picks([...slots, { ...slot, cinemaId: 2 }], "Alle")[0]?.best.cinemaId,
  ).toBe(2);
  expect(picks(slots, "Alle", [1, 2])).toEqual([]);
});

test("regional premieres, local additions and events use independent evidence", () => {
  expect(picks([slot], "Kinostarts")).toEqual([]);
  expect(picks([{ ...slot, region: "DE" }], "Kinostarts")[0]?.best.debut).toBe(
    "2026-12-30",
  );
  expect(picks([slot], "Neu vor Ort")).toEqual([]);
  expect(picks([slot], "Neu vor Ort", [3])).toHaveLength(1);
  expect(picks([{ ...slot, recent: false }], "Neu vor Ort", [3])).toEqual([]);
  expect(
    picks([slot, { ...slot, labels: ["Preview"] }], "Events")[0]?.best.labels,
  ).toEqual(["Preview"]);
});

test("personal picks explain explicit genres before watchlist matches and real screening preferences", () => {
  const candidate = (
    movieId: number,
    genres: string | null,
    cinemaId = 1,
    labels: string[] = [],
  ) => ({
    ...film,
    movieId,
    tmdbId: movieId + 100,
    genres,
    slots: [{ ...slot, movieId, cinemaId, labels }],
  });
  const selection = discoveryPicks(
    [
      candidate(1, "Drama, Krimi"),
      candidate(2, null, 2),
      candidate(3, "Drama"),
      candidate(4, "Abenteuer, Komödie"),
      candidate(5, "Krimi", 1, ["Ausverkauft"]),
      candidate(6, "Komödie", 3),
      candidate(7, "Dramatik"),
    ],
    { pinnedIds: [2], language: "any" },
    new Set([3]),
    "Für dich",
    now,
  );
  const saves = [{ movieId: null, tmdbId: 101, name: "Testfilm" }];
  const forMe = recommendations(selection, saves, ["Komödie"], true);
  expect(forMe.map((p) => [p.movie.movieId, p.reason])).toEqual([
    [4, "Lieblingsgenre: Komödie"],
    [3, "Drama wie „Testfilm“ auf deiner Merkliste"],
    [2, "Deine Vorlieben: Angeheftet"],
  ]);
  const english = recommendations(selection, saves, ["Komödie"], true, true);
  expect(english.map((p) => [p.movie.movieId, p.reason])).toEqual([
    [4, "Favourite genre: Comedy"],
    [3, "Drama like “Testfilm” on your watchlist"],
    [2, "Your preferences: Pinned"],
  ]);
  expect(english.map((p) => p.movie)).toEqual(forMe.map((p) => p.movie));
  expect(english[0]?.movie.genres).toBe("Abenteuer, Komödie");
  expect(
    recommendations(selection, saves, [], false).map((p) => p.movie.movieId),
  ).toEqual([2]);
  expect(
    recommendations(selection, [], [], true).map((p) => p.movie.movieId),
  ).toEqual([2]);
});

test("discovery display labels never rewrite category or genre keys", () => {
  expect(discoveryLabel("Für dich", true)).toBe("For you");
  expect(discoveryLabel("Neu vor Ort", true)).toBe("New locally");
  expect(discoveryGenres("Abenteuer, Komödie, Unbekannt", true)).toBe(
    "Adventure, Comedy, Unbekannt",
  );
  expect(discoveryGenres("Abenteuer, Komödie", false)).toBe(
    "Abenteuer, Komödie",
  );
  expect(discoveryLabel("OV", true)).toBe("OV");
});

test("release windows and link days follow the cinema region around UK midnight", () => {
  const midnight = new Date("2027-07-01T22:30:00Z");
  const programme = (region: string, day: string) => [
    {
      ...film,
      releases: [{ region, day }],
      slots: [{ ...slot, region, dateTime: new Date("2027-07-02T18:00Z") }],
    },
  ];
  const releases = (region: string, day: string) =>
    discoveryPicks(
      programme(region, day),
      { pinnedIds: [], language: "any" },
      new Set(),
      "Kinostarts",
      midnight,
    );
  expect(releases("GB", "2027-06-25")).toHaveLength(1);
  expect(releases("DE", "2027-06-25")).toHaveLength(0);
  expect(releases("GB", "2027-07-08")).toHaveLength(0);
  expect(releases("DE", "2027-07-08")).toHaveLength(1);
  expect(scheduleDateKey(midnight, discoveryTimeZone("GB"))).toBe("2027-07-01");
  expect(scheduleDateKey(midnight, discoveryTimeZone("AT"))).toBe("2027-07-02");
});
