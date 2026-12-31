/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers must be awaited. */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import { getEBilletMovies } from "../src/providers/ebillet/getEBilletMovies";

const NOW = Date.parse("2026-12-28T09:00:00Z");
const window = (overrides: Record<string, unknown> = {}) => ({
  enabled: true,
  start: "0001-01-01T00:00:00+01:00",
  end: "2027-12-31T23:59:00+01:00",
  ...overrides,
});
const film = (overrides: Record<string, unknown> = {}) => ({
  id: 38902,
  baseId: 12,
  name: "Film &amp; venner",
  originalName: "Original film",
  type: "Normal",
  directors: ["Director"],
  actors: ["Actor One", "Actor Two"],
  length: "01:51",
  openingDate: "2026-12-25T00:00:00",
  descriptions: { da: "<p>Synopsis</p>" },
  posters: { hd: "https://poster.ebillet.dk/film.jpg" },
  ...overrides,
});
const session = (overrides: Record<string, unknown> = {}) => ({
  id: 18469,
  movieId: 38902,
  organizerId: 169,
  locationId: 3,
  locationName: "Sal 1",
  dateTime: "2026-12-28T19:30:00+01:00",
  showInfo: window(),
  buyInfo: window(),
  reserveInfo: window({ enabled: false }),
  freeSeats: 117,
  ...overrides,
});
const payload = (
  showtimes: unknown[] = [session()],
  movies: unknown[] = [film()],
) => ({
  organizers: [
    {
      id: 169,
      name: "Skibby Kino",
      locations: [{ id: 3, organizerId: 169, name: "Sal 1" }],
    },
  ],
  movies,
  showtimes,
  movieBases: [],
  eventGroups: [],
  showtimeTypes: [],
});
let fetchSpy = spyOn(globalThis, "fetch");
let nowSpy = spyOn(Date, "now");
beforeEach(() => {
  fetchSpy = spyOn(globalThis, "fetch");
  nowSpy = spyOn(Date, "now");
});
afterEach(() => {
  fetchSpy.mockRestore();
  nowSpy.mockRestore();
});
const respond = (data: unknown, status = 200) => {
  nowSpy.mockReturnValue(NOW);
  fetchSpy.mockResolvedValue(new Response(JSON.stringify(data), { status }));
};

test("EBillet uses the direct central API and organizer-scoped native identities", async () => {
  respond(payload());
  const catalog = await getEBilletMovies(42, "169");
  expect(fetchSpy).toHaveBeenCalledWith(
    "https://buy.ebillet.dk/api/movies?organizerIds=169",
    expect.objectContaining({
      headers: { Accept: "application/json" },
      redirect: "error",
    }),
  );
  expect(catalog.provider).toBe("EBillet");
  expect(catalog.movies).toMatchObject([
    {
      cinemaId: 42,
      provider: "EBillet",
      providerFilmId: "169:38902",
      name: "Film & venner",
      evidence: {
        originalTitle: "Original film",
        director: "Director",
        cast: ["Actor One", "Actor Two"],
        runtimeMinutes: 111,
      },
      sourceMetadata: {
        fallback: {
          overview: "Synopsis",
          posterUrl: "https://poster.ebillet.dk/film.jpg",
        },
      },
    },
  ]);
  expect(catalog.showings).toMatchObject([
    {
      provider: "EBillet",
      cinemaId: 42,
      providerFilmId: "169:38902",
      providerSessionId: "169:18469",
      dateTime: new Date("2026-12-28T18:30:00Z"),
      bookingUrl: "https://buy.ebillet.dk/billetter/38902/18469?org=169",
      showingAdditionalData: ["Sal 1"],
      evidence: catalog.movies[0]?.evidence,
    },
  ]);
  expect(catalog.completeCinemaPrograms).toEqual([
    { cinemaId: 42, from: new Date(NOW) },
  ]);
});

test("EBillet uses the generic booking host for a different independent cinema", async () => {
  const data = payload(
    [session({ organizerId: 176, movieId: 39313, id: 16761, locationId: 1 })],
    [film({ id: 39313 })],
  );
  data.organizers = [
    {
      id: 176,
      name: "Allerød Bio",
      locations: [{ id: 1, organizerId: 176, name: "Sal 1" }],
    },
  ];
  respond(data);
  expect((await getEBilletMovies(43, "176")).showings[0]?.bookingUrl).toBe(
    "https://buy.ebillet.dk/billetter/39313/16761?org=176",
  );
});

test("EBillet filters hidden, expired, not-yet-visible and past sessions", async () => {
  for (const overrides of [
    { showInfo: window({ enabled: false }) },
    { showInfo: window({ start: "2026-12-29T00:00:00+01:00" }) },
    { showInfo: window({ end: "2026-12-28T09:59:59+01:00" }) },
    { dateTime: "2026-12-28T09:00:00+01:00" },
  ]) {
    respond(payload([session(overrides)]));
    const result = await getEBilletMovies(42, "169");
    expect(result.showings).toEqual([]);
    expect(result.movies).toEqual([]);
    expect(result.completeCinemaPrograms).toBeUndefined();
  }
});

test("EBillet retains unavailable screenings without falsely offering a booking link", async () => {
  for (const buyInfo of [
    window({ enabled: false }),
    window({ start: "2026-12-29T00:00:00+01:00" }),
    window({ end: "2026-12-28T09:59:59+01:00" }),
  ]) {
    respond(payload([session({ buyInfo, freeSeats: 0 })]));
    const catalog = await getEBilletMovies(42, "169");
    expect(catalog.showings).toHaveLength(1);
    expect(catalog.showings[0]?.bookingUrl).toBeNull();
    expect(catalog.showings[0]?.sourceMetadata).toMatchObject({
      canBuy: false,
      canReserve: false,
    });
  }
  respond(
    payload([
      session({ buyInfo: window({ enabled: false }), reserveInfo: window() }),
    ]),
  );
  expect((await getEBilletMovies(42, "169")).showings[0]?.bookingUrl).toContain(
    "/billetter/",
  );
  respond(payload([session({ freeSeats: 0 })]));
  const soldOut = await getEBilletMovies(42, "169");
  expect(soldOut.showings).toHaveLength(1);
  expect(soldOut.showings[0]?.bookingUrl).toBeNull();
  expect(soldOut.showings[0]?.sourceMetadata?.soldOut).toBe(true);
});

test("EBillet preserves Copenhagen winter/summer offsets and midnight", async () => {
  for (const [dateTime, expected] of [
    ["2027-01-01T00:30:00+01:00", "2026-12-31T23:30:00.000Z"],
    ["2027-07-01T00:30:00+02:00", "2027-06-30T22:30:00.000Z"],
    ["2027-10-31T02:30:00+02:00", "2027-10-31T00:30:00.000Z"],
    ["2027-10-31T02:30:00+01:00", "2027-10-31T01:30:00.000Z"],
  ]) {
    respond(payload([session({ dateTime })]));
    expect(
      (await getEBilletMovies(42, "169")).showings[0]?.dateTime.toISOString(),
    ).toBe(expected);
  }
});

test("EBillet deduplicates exact native sessions, not titles, rooms or film versions", async () => {
  const data = payload(
    [
      session(),
      session(),
      session({ id: 18470, movieId: 38903 }),
      session({ id: 18471, locationId: 4, locationName: "Sal 2" }),
    ],
    [film(), film({ id: 38903, is3D: true })],
  );
  data.organizers[0]?.locations.push({
    id: 4,
    organizerId: 169,
    name: "Sal 2",
  });
  respond(data);
  const result = await getEBilletMovies(42, "169");
  expect(result.movies).toHaveLength(2);
  expect(result.showings).toHaveLength(3);
  expect(result.showings[1]?.showingAdditionalData).toContain("3D");
  expect(result.showings[2]?.showingAdditionalData).toContain("Sal 2");
});

test("EBillet fails closed on HTTP, network, malformed JSON and foreign envelopes", async () => {
  for (const data of [
    null,
    {},
    { ...payload(), showtimes: null },
    { ...payload(), movies: null },
    { ...payload(), organizers: [] },
    { ...payload(), organizers: [{ id: 176 }] },
  ]) {
    respond(data);
    await expect(getEBilletMovies(42, "169")).rejects.toThrow();
  }
  respond(payload(), 503);
  await expect(getEBilletMovies(42, "169")).rejects.toThrow("HTTP 503");
  fetchSpy.mockResolvedValue(new Response("<html>blocked</html>"));
  await expect(getEBilletMovies(42, "169")).rejects.toThrow();
  fetchSpy.mockRejectedValue(new Error("network failure"));
  await expect(getEBilletMovies(42, "169")).rejects.toThrow("network failure");
});

test("hidden placeholders and impossible reservation windows don't hide visible screenings", async () => {
  respond(
    payload(
      [
        session({ id: 1, movieId: 2, showInfo: window({ enabled: false }) }),
        session({
          buyInfo: window({ enabled: false }),
          reserveInfo: window({ start: "2028-01-01T00:00:00+01:00" }),
        }),
      ],
      [film(), film({ id: 2, name: "" })],
    ),
  );
  const catalog = await getEBilletMovies(42, "169");
  expect(catalog.movies).toHaveLength(1);
  expect(catalog.showings.map((s) => s.bookingUrl)).toEqual([null]);
});

test("EBillet rejects unsafe identities, missing references, bad times and availability", async () => {
  for (const overrides of [
    { id: 0 },
    { id: "9007199254740993" },
    { id: "1&org=176" },
    { movieId: 999 },
    { organizerId: 176 },
    { locationId: 999 },
    { dateTime: "2027-01-01T20:00:00" },
    { dateTime: "2027-02-30T20:00:00+01:00" },
    { dateTime: "2027-01-01T24:00:00+01:00" },
    { dateTime: "2027-07-01T20:00:00+01:00" },
    { dateTime: "2027-03-28T02:30:00+01:00" },
    { dateTime: "2027-01-01T20:00:00+25:00" },
    { showInfo: null },
    { buyInfo: {} },
    { reserveInfo: window({ enabled: "true" }) },
    { showInfo: window({ start: "2026-12-28T00:00:00" }) },
  ]) {
    respond(payload([session(overrides)]));
    await expect(getEBilletMovies(42, "169")).rejects.toThrow();
  }
});

test("EBillet rejects conflicting reused native IDs and invalid film/auditorium records", async () => {
  for (const data of [
    payload(
      [session(), session({ movieId: 38903 })],
      [film(), film({ id: 38903 })],
    ),
    payload([session()], [film(), film({ name: "Other film" })]),
    payload([session()], [film({ name: " " })]),
    payload([session()], [film({ id: "bad" })]),
    {
      ...payload(),
      organizers: [{ id: 169, locations: [{ id: 3, organizerId: 176 }] }],
    },
  ]) {
    respond(data);
    await expect(getEBilletMovies(42, "169")).rejects.toThrow();
  }
});

test("EBillet never asserts replacement coverage, including valid empty programmes", async () => {
  respond(payload([], []));
  const result = await getEBilletMovies(42, "169");
  expect(result).toEqual({ provider: "EBillet", movies: [], showings: [] });
});

test("EBillet rejects unsafe configuration before fetching", async () => {
  for (const organizerId of [
    "0",
    "-1",
    "01",
    "169.0",
    " 169",
    "169,176",
    "169&org=176",
    "9007199254740993",
  ]) {
    await expect(getEBilletMovies(42, organizerId)).rejects.toThrow(
      "invalid native ID",
    );
  }
  for (const cinemaId of [
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    await expect(getEBilletMovies(cinemaId, "169")).rejects.toThrow(
      "invalid cinema ID",
    );
  }
  expect(fetchSpy).not.toHaveBeenCalled();
});
