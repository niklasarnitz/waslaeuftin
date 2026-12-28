/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { afterEach, expect, spyOn, test } from "bun:test";

import { getAtlasMovies } from "@waslaeuftin/cinema-providers/internal/providers/atlas/getAtlasMovies";

const VENUES = {
  atlasbio: "5d2ab7c4-2fba-4502-8e64-b546195beab3",
  humlebio: "e5925aee-47ab-40fd-b9bd-023e2f56c3a2",
};
const FILM = "85a5bb85-1ee5-4351-bf40-0cb38ae562e6";
const SCREEN = "9820ad73-df9a-4179-8e95-4a43b1951d42";
const SESSION = "ed0e06aa-b859-4a5d-b3d4-cf360c86fedb";
const NOW = Date.parse("2026-12-28T09:00:00Z");
const film = {
  id: FILM,
  title: "Asterix &amp; Obelix",
  originalTitle: "Astérix",
  duration: 86,
  director: "A Director",
  filmCast: "One Actor, Two Actor",
  description: "<p>A story</p>",
  posters: ["https://medstore.atlasbio.dk/poster.jpg"],
  genres: [{ name: "Animation" }],
};
const session = (overrides = {}) => ({
  id: SESSION,
  cinemaId: VENUES.atlasbio,
  movieId: FILM,
  screenId: SCREEN,
  screeningTimeFrom: "2026-12-29T10:00:00+01:00",
  screeningTimeTo: "2026-12-29T11:46:00+01:00",
  saleTimeTo: "2026-12-29T10:00:00+01:00",
  availabilityStatus: 3,
  audience: 11,
  maxOccupancy: 109,
  restrictedToCardTypeIds: [],
  printType: "2D",
  language: "DA",
  subtitles: "EN",
  tagGroups: [{ symbol: "Dansk tale", tags: [{ symbol: "Dansk tale" }] }],
  ...overrides,
});
const nativeFetch = globalThis.fetch;
let restoreFetch: (() => void) | undefined;
let restoreNow: (() => void) | undefined;
afterEach(() => {
  restoreFetch?.();
  restoreNow?.();
});
function fixture(
  sessions: unknown = [session()],
  films: unknown = [film],
  status = 200,
  now = NOW,
) {
  const nowSpy = spyOn(Date, "now").mockReturnValue(now);
  restoreNow = () => nowSpy.mockRestore();
  const calls: string[] = [];
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      calls.push(url.href);
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      const data = url.pathname.endsWith("/screening")
        ? sessions
        : url.pathname.endsWith("/screenhead")
          ? [{ id: SCREEN, name: "Sal 1" }]
          : films;
      return Promise.resolve(new Response(JSON.stringify(data), { status }));
    },
  );
  restoreFetch = () => fetchSpy.mockRestore();
  return calls;
}

test("AtlasDK joins direct JSON, preserves identities and metadata and deduplicates", async () => {
  const calls = fixture([session(), session()]);
  const result = await getAtlasMovies(101, "atlasbio");
  expect(calls).toHaveLength(3);
  expect(
    calls.every((url) => new URL(url).hostname === "restapi.atlasbio.dk"),
  ).toBe(true);
  const schedule = new URL(
    calls.find((url) => url.includes("/screening?")) ??
      "https://missing.invalid",
  );
  expect(schedule.pathname).toBe(`/api/cinema/${VENUES.atlasbio}/screening`);
  expect(schedule.searchParams.get("dateTimeFrom")).toBe("2026-12-28T00:00:00");
  expect(schedule.searchParams.get("dateTimeTo")).toBe("2027-05-26T23:59:59");
  expect(result.provider).toBe("AtlasDK");
  expect(result.fetchedCinemaIds).toEqual([101]);
  expect(result.completeCinemaPrograms).toBeUndefined();
  expect(result.movies).toHaveLength(1);
  expect(result.movies[0]).toMatchObject({
    cinemaId: 101,
    name: "Asterix & Obelix",
    providerFilmId: `atlasbio:${FILM}`,
    evidence: {
      originalTitle: "Astérix",
      runtimeMinutes: 86,
      cast: ["One Actor", "Two Actor"],
    },
    sourceMetadata: { fallback: { overview: "A story", genres: "Animation" } },
  });
  expect(result.showings).toHaveLength(1);
  expect(result.showings[0]).toMatchObject({
    providerSessionId: `atlasbio:${SESSION}`,
    bookingUrl: `https://atlasbio.dk/site/buy/seats?screeningId=${SESSION}&cinemaId=${VENUES.atlasbio}`,
    showingAdditionalData: ["Sal 1", "2D", "DA", "sub: EN", "Dansk tale"],
    sourceMetadata: {
      venueId: VENUES.atlasbio,
      timezone: "Europe/Copenhagen",
      canBook: true,
    },
  });
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    "2026-12-29T09:00:00.000Z",
  );
});

test("Humle uses only its own host and scoped booking identity", async () => {
  const calls = fixture([session({ cinemaId: VENUES.humlebio })]);
  const result = await getAtlasMovies(102, "humlebio");
  expect(
    calls.every((url) => new URL(url).hostname === "restapi.humlebio.dk"),
  ).toBe(true);
  expect(result.showings[0]).toMatchObject({
    cinemaId: 102,
    providerFilmId: `humlebio:${FILM}`,
    providerSessionId: `humlebio:${SESSION}`,
    bookingUrl: `https://humlebio.dk/site/buy/seats?screeningId=${SESSION}&cinemaId=${VENUES.humlebio}`,
  });
});

test("past, out-of-window and card-restricted sessions are excluded", async () => {
  fixture([
    session({
      id: "00000000-0000-0000-0000-000000000001",
      screeningTimeFrom: "2026-12-27T10:00:00+01:00",
    }),
    session({
      id: "00000000-0000-0000-0000-000000000002",
      restrictedToCardTypeIds: [FILM],
    }),
    session({
      id: "00000000-0000-0000-0000-000000000003",
      screeningTimeFrom: "2028-12-29T10:00:00+01:00",
      screeningTimeTo: "2028-12-29T12:00:00+01:00",
    }),
    session(),
  ]);
  expect((await getAtlasMovies(1, "atlasbio")).showings).toHaveLength(1);
});

test("summer offsets and Copenhagen calendar windows do not depend on process timezone", async () => {
  const calls = fixture(
    [
      session({
        screeningTimeFrom: "2027-07-02T10:00:00+02:00",
        screeningTimeTo: "2027-07-02T12:00:00+02:00",
        saleTimeTo: "2027-07-02T10:00:00+02:00",
      }),
    ],
    [film],
    200,
    Date.parse("2027-07-01T22:30:00Z"),
  );
  const result = await getAtlasMovies(1, "atlasbio");
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    "2027-07-02T08:00:00.000Z",
  );
  expect(
    new URL(calls[0] ?? "https://missing.invalid").searchParams.get(
      "dateTimeFrom",
    ),
  ).toBe("2027-07-02T00:00:00");
});

test("sold out, expired sales and unknown availability retain schedule without purchase links", async () => {
  for (const override of [
    { audience: 109 },
    { saleTimeTo: "2026-12-28T09:00:00+01:00" },
    { availabilityStatus: 0 },
    { availabilityStatus: 999 },
  ]) {
    fixture([session(override)]);
    const result = await getAtlasMovies(1, "atlasbio");
    expect(result.showings).toHaveLength(1);
    expect(result.showings[0]?.bookingUrl).toBeNull();
    restoreFetch?.();
    restoreNow?.();
  }
});

test("malformed joins, venue, timestamps, flags and conflicting IDs fail closed", async () => {
  for (const override of [
    { cinemaId: VENUES.humlebio },
    { movieId: SESSION },
    { screenId: SESSION },
    { id: "bad-id" },
    { screeningTimeFrom: "2026-12-29T10:00:00" },
    { screeningTimeFrom: "2026-12-29T10:00:00+02:00" },
    { screeningTimeFrom: "2026-02-30T10:00:00+01:00" },
    { screeningTimeFrom: "2026-12-29T24:00:00+01:00" },
    { screeningTimeTo: "2026-12-29T09:00:00+01:00" },
    { restrictedToCardTypeIds: null },
    { availabilityStatus: "3" },
  ]) {
    fixture([session(override)]);
    await expect(getAtlasMovies(1, "atlasbio")).rejects.toThrow();
    restoreFetch?.();
    restoreNow?.();
  }
  fixture([session(), session({ language: "EN" })]);
  await expect(getAtlasMovies(1, "atlasbio")).rejects.toThrow("conflicting");
});

test("empty JSON cannot claim withdrawal; invalid JSON shape or HTTP cannot mark freshness", async () => {
  fixture([], []);
  const empty = await getAtlasMovies(1, "atlasbio");
  expect(empty.showings).toEqual([]);
  expect(empty.completeCinemaPrograms).toBeUndefined();
  restoreFetch?.();
  restoreNow?.();
  for (const [sessions, status] of [
    [{}, 200],
    [[], 403],
    [[], 500],
  ] as const) {
    fixture(sessions, [], status);
    await expect(getAtlasMovies(1, "atlasbio")).rejects.toThrow();
    restoreFetch?.();
    restoreNow?.();
  }
});

test("unsafe configuration fails before HTTP", async () => {
  const calls = fixture();
  for (const id of ["", "Atlasbio", "../atlasbio", "atlasbio.dk", "toString"])
    await expect(getAtlasMovies(1, id)).rejects.toThrow("configuration");
  for (const cinemaId of [0, -1, NaN, 1.5])
    await expect(getAtlasMovies(cinemaId, "atlasbio")).rejects.toThrow(
      "configuration",
    );
  expect(calls).toEqual([]);
});

test.skipIf(process.env.RUN_LIVE_PROVIDER_TESTS !== "1")(
  "live Atlas and Humle direct API catalogs (no checkout)",
  async () => {
    for (const [id, cinemaId] of [
      ["atlasbio", 99001],
      ["humlebio", 99002],
    ] as const) {
      let requests = 0;
      const spy = spyOn(globalThis, "fetch").mockImplementation(
        (input, init) => {
          requests++;
          return nativeFetch(input, init);
        },
      );
      restoreFetch = () => spy.mockRestore();
      const result = await getAtlasMovies(cinemaId, id);
      expect(result.showings.length).toBeGreaterThan(0);
      expect(result.completeCinemaPrograms).toBeUndefined();
      expect(requests).toBe(3);
      console.info("AtlasDK live", id, {
        movies: result.movies.length,
        showings: result.showings.length,
        bookable: result.showings.filter((showing) => showing.bookingUrl)
          .length,
      });
      spy.mockRestore();
    }
  },
  180_000,
);
