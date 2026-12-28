import { describe, expect, test } from "bun:test";

import type { ScreeningRow } from "@waslaeuftin/scripts/update-movies/screeningConflicts";
import {
  createConflictReport,
  findScreeningConflicts,
} from "@waslaeuftin/scripts/update-movies/screeningConflicts";

const at = (hour: number) => new Date(Date.UTC(2099, 0, 1, hour));
let nextId = 1;
const row = (overrides: Partial<ScreeningRow> = {}): ScreeningRow => {
  const id = nextId++;
  return {
    id,
    cinemaId: 1,
    movieId: 10,
    movieName: "Film",
    tmdbMovieId: null,
    dateTime: at(18),
    rawMovieName: "Film",
    sourceProvider: "CineStar",
    providerFilmId: "f1",
    providerSessionId: `s${id}`,
    showingAdditionalData: [],
    ...overrides,
  };
};
const kinds = (...rows: ScreeningRow[]) =>
  findScreeningConflicts(rows).map(({ status, kind }) => `${status}:${kind}`);

describe("same venue and time", () => {
  test.each<[string, Partial<ScreeningRow>, Partial<ScreeningRow>, string[]]>([
    [
      "distinct sessions of one movie are parallel auditoriums",
      { showingAdditionalData: ["Saal 1"] },
      { showingAdditionalData: ["Saal 2"] },
      ["parallel:parallel-sessions-same-movie"],
    ],
    [
      "a legacy row without a session is only a candidate",
      { providerSessionId: "", sourceProvider: null, providerFilmId: null },
      {},
      ["candidate:missing-session-same-movie"],
    ],
    [
      "sessions of different providers are not comparable",
      { sourceProvider: "KinoHeld", providerSessionId: "1" },
      { providerSessionId: "1" },
      ["candidate:incomparable-providers-same-movie"],
    ],
    [
      "one session cannot show two movies",
      { providerSessionId: "1" },
      {
        providerSessionId: "1",
        movieId: 11,
        providerFilmId: "f2",
        rawMovieName: "Other",
      },
      ["conflict:same-session-different-movies"],
    ],
    [
      "one film in two auditoriums cannot be two movies",
      {},
      { movieId: 11 },
      [
        "conflict:parallel-sessions-different-movies",
        "conflict:provider-film-different-movies",
      ],
    ],
    [
      "a legacy row with the same title but another movie stays unverified",
      { providerSessionId: "", sourceProvider: null, providerFilmId: null },
      { movieId: 11 },
      ["candidate:missing-session-different-movies"],
    ],
    [
      "different films at one time are ordinary programming",
      { providerSessionId: "" },
      { movieId: 11, providerFilmId: "f2", rawMovieName: "Other" },
      [],
    ],
    [
      "equal session numbers of two known providers are a coincidence",
      { providerSessionId: "1" },
      {
        providerSessionId: "1",
        sourceProvider: "KinoHeld",
        movieId: 11,
        rawMovieName: "Other",
      },
      [],
    ],
  ])("%s", (_, a, b, expected) => {
    expect(kinds(row(a), row(b))).toEqual(expected);
    expect(kinds(row(b), row(a))).toEqual(expected);
  });

  test("the same movie at another time is not a duplicate", () => {
    expect(kinds(row(), row({ dateTime: at(20) }))).toEqual([]);
  });
});

describe("identities across times", () => {
  const later = { dateTime: at(20) };

  test("one provider film with one title and two movies is a conflict", () => {
    const a = row();
    const b = row({ ...later, movieId: 11 });
    expect(findScreeningConflicts([a, b])).toMatchObject([
      {
        status: "conflict",
        kind: "provider-film-different-movies",
        cinemaId: 1,
        identities: [
          { movieId: 10, showingIds: [a.id] },
          { movieId: 11, showingIds: [b.id] },
        ],
      },
    ]);
  });

  test("a renamed film ID or an unannounced programme stays unverified", () => {
    const expected = ["candidate:provider-film-different-movies"];
    expect(
      kinds(row(), row({ ...later, movieId: 11, rawMovieName: "Other" })),
    ).toEqual(expected);
    expect(
      kinds(
        row({ rawMovieName: "Sneak Preview" }),
        row({ ...later, movieId: 11, rawMovieName: "Sneak Preview" }),
      ),
    ).toEqual(expected);
  });

  test("a title with changed film IDs is a candidate, split by movie", () => {
    expect(kinds(row(), row({ ...later, providerFilmId: "f2" }))).toEqual([
      "candidate:title-changed-film-id-same-movie",
    ]);
    expect(
      kinds(row(), row({ ...later, providerFilmId: "f2", movieId: 11 })),
    ).toEqual(["candidate:title-changed-film-id-different-movies"]);
  });

  test("film IDs of different or unknown providers are never compared", () => {
    for (const sourceProvider of ["KinoHeld", null])
      expect(
        kinds(row(), row({ ...later, movieId: 11, sourceProvider })),
      ).toEqual([]);
  });
});

test("limits findings per kind but counts every finding and showing once", () => {
  const report = createConflictReport(1);
  report.addCinema([row(), row(), row()]);
  report.addCinema([row({ cinemaId: 2 }), row({ cinemaId: 2 })]);
  report.addCinema([
    row({ cinemaId: 3, providerSessionId: "x" }),
    row({
      cinemaId: 3,
      providerSessionId: "x",
      movieId: 11,
      providerFilmId: "f2",
      rawMovieName: "Other",
    }),
  ]);
  const groups = report.result();
  expect(groups.map((group) => group.status)).toEqual(["conflict", "parallel"]);
  expect(groups[1]).toMatchObject({
    findingCount: 4,
    showingCount: 5,
    cinemaCount: 2,
    omittedFindings: 3,
  });
  expect(groups[1]!.findings).toHaveLength(1);
});

test("reports never contain URLs used as session or film IDs", () => {
  const report = createConflictReport(10);
  const url = "https://kinotickets.express/test/booking/1?token=secret";
  report.addCinema([
    row({ providerSessionId: url, providerFilmId: url }),
    row({
      providerSessionId: url,
      providerFilmId: url,
      movieId: 11,
      rawMovieName: `Film ${url}`,
      showingAdditionalData: [url],
    }),
  ]);
  const output = JSON.stringify(report.result());
  expect(output).toContain("same-session-different-movies");
  expect(output).not.toMatch(/https?:|booking|secret/);
});
