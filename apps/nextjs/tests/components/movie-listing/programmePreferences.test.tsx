import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type {
  ListingCinemaEntry,
  ListingMovieCard,
  ListingShowing,
} from "@waslaeuftin/core";
import type { ProgrammePreferences } from "@waslaeuftin/helpers/programmePreferences";
import { MovieCard } from "@waslaeuftin/components/movie-listing/MovieCard";
import { ScreeningTimeline } from "@waslaeuftin/components/movie-listing/ScreeningTimeline";
import {
  matchedLanguage,
  rankProgramme,
} from "@waslaeuftin/helpers/programmePreferences";

const showing = (
  id: number,
  additional: string[] = [],
  hour = 18,
  tags: string[] = [],
): ListingShowing => ({
  id,
  dateTime: `2099-12-27T${hour}:00:00Z`,
  timeZone: "Europe/Berlin",
  bookingUrl: `https://tickets.example/${id}`,
  tags,
  showingAdditionalData: additional,
});
const at = (
  cinemaId: number,
  next: ListingShowing,
  distanceKm?: number,
): ListingCinemaEntry => ({
  cinema: {
    id: cinemaId,
    slug: `kino-${cinemaId}`,
    name: `Kino ${cinemaId}`,
    distanceKm,
  },
  showings: [next],
  nextShowing: next,
});
const film = (
  name: string,
  ...cinemas: ListingCinemaEntry[]
): ListingMovieCard => ({
  name,
  coverUrl: null,
  cinemas,
  showingsCount: cinemas.length,
});
const prefer = (
  language: ProgrammePreferences["language"],
  ...pinnedIds: number[]
): ProgrammePreferences => ({ language, pinnedIds });
const ticketOrder = (html: string) =>
  [...html.matchAll(/href="https:\/\/tickets\.example\/(\d+)"/g)].map((match) =>
    Number(match[1]),
  );

describe("matchedLanguage", () => {
  test.each<[ProgrammePreferences["language"], string[], boolean]>([
    ["de", ["Saal 1", "Deutsch"], true],
    ["de", ["Deutsche Fassung"], true],
    ["de", ["Dt. Fassung"], true],
    ["de", ["DF"], true],
    ["de", ["Deutsche Fassung mit englischen Untertiteln"], true],
    ["de", ["OmU", "Deutsch"], false],
    ["de", ["Deutsche Untertitel"], false],
    ["de", ["Deutsches Haus"], false],
    ["de", ["2D"], false],
    ["de", [], false],
    ["en", ["English"], true],
    ["en", ["OV (Englisch)"], true],
    ["en", ["OV Englisch"], true],
    ["en", ["Englische Originalversion"], true],
    ["en", ["OV"], false],
    ["en", ["OmU, Englisch"], false],
    ["en", ["OmeU"], false],
    ["en", ["mit engl. Untertiteln"], false],
    ["ov", ["OV"], true],
    ["ov", ["Originalversion"], true],
    ["ov", ["OmU"], false],
    ["omu", ["OmU"], true],
    ["omu", ["OmeU"], true],
    ["omu", ["OV"], false],
    ["any", ["Deutsch", "OV"], false],
  ])("%s with %j is %p", (language, tags, expected) => {
    for (const candidate of [showing(1, tags), showing(1, [], 18, tags)])
      expect(Boolean(matchedLanguage(candidate, prefer(language)))).toBe(
        expected,
      );
  });
});

test("films rank by their best cinema and otherwise keep the chosen sort", () => {
  const movies = [
    film("Weder noch", at(1, showing(1))),
    film("Sprache", at(1, showing(2)), at(3, showing(3, ["OmU"]))),
    // Pin and language match at different cinemas do not add up.
    film("Getrennt", at(1, showing(4, ["OmU"])), at(2, showing(5))),
    film("Beides", at(2, showing(6, ["OmU"]))),
    film("Gemerkt", at(2, showing(7))),
    film("Auch nicht", at(3, showing(8))),
  ];
  const before = structuredClone(movies);
  expect(rankProgramme(movies, prefer("omu", 2)).map((m) => m.name)).toEqual([
    "Beides",
    "Getrennt",
    "Gemerkt",
    "Sprache",
    "Weder noch",
    "Auch nicht",
  ]);
  expect(movies).toEqual(before);
  expect(rankProgramme(movies, prefer("any"))).toEqual(movies);
});

test("a film card leads with the preferred cinema, then distance, and keeps all others", () => {
  const movie = film(
    "Dune",
    at(1, showing(1), 1),
    at(2, showing(2, ["OV"]), 9),
    at(3, showing(3, ["OV"]), 5),
    at(4, showing(4), 20),
  );
  const order = (preferences?: ProgrammePreferences) =>
    ticketOrder(
      renderToStaticMarkup(
        <MovieCard movie={movie} preferences={preferences} />,
      ),
    );
  expect(order()).toEqual([1, 3, 2, 4]);
  expect(order(prefer("ov"))).toEqual([3, 2, 1, 4]);
  expect(order(prefer("ov", 4))).toEqual([4, 3, 2, 1]);
});

test("only pinned cinemas and confirmed versions are marked", () => {
  const movie = film("Dune", at(1, showing(1, ["Deutsch"])), at(2, showing(2)));
  const render = (preferences?: ProgrammePreferences) =>
    renderToStaticMarkup(<MovieCard movie={movie} preferences={preferences} />);
  const marks = (html: string, text: string) => html.split(text).length - 1;

  const marked = render(prefer("de", 2));
  expect(marks(marked, "Bevorzugtes Kino: ")).toBe(1);
  expect(marks(marked, "Passt zur Sprachauswahl: ")).toBe(1);
  for (const html of [render(), render(prefer("any"))]) {
    expect(html).not.toContain("Bevorzugtes Kino");
    expect(html).not.toContain("Passt zur Sprachauswahl");
  }
});

test("format and language must coincide to outrank separate matches, without hiding other films", () => {
  const preferences = { ...prefer("ov"), format: "IMAX" as const };
  const separate = at(1, showing(1, ["OV"]));
  separate.showings.push(showing(2, ["IMAX"]));
  const combined = film("Beides", at(2, showing(3, ["OV", "IMAX 3D"])));
  const films = [
    film("Unbekannt", at(3, showing(4))),
    film("Getrennt", separate),
    combined,
  ];
  expect(rankProgramme(films, preferences).map((item) => item.name)).toEqual([
    "Beides",
    "Getrennt",
    "Unbekannt",
  ]);
  const html = renderToStaticMarkup(
    <MovieCard movie={combined} preferences={preferences} />,
  );
  expect(html).toContain("Bevorzugtes Format: ");
});

test("the timeline marks preferences but stays chronological", () => {
  const html = renderToStaticMarkup(
    <ScreeningTimeline
      preferences={prefer("omu", 2)}
      movies={[
        film(
          "Dune",
          at(2, showing(3, ["OmU"], 20)),
          at(1, showing(1, [], 17)),
          at(3, showing(2, [], 18)),
        ),
      ]}
    />,
  );
  expect(ticketOrder(html)).toEqual([1, 2, 3]);
  expect(html).toContain("Bevorzugtes Kino: ");
  expect(html).toContain("Passt zur Sprachauswahl: ");
});
