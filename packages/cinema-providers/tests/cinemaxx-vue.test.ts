/* eslint-disable @typescript-eslint/no-non-null-assertion -- Test fixtures have known shapes. */
/* eslint-disable @typescript-eslint/require-await -- Async HTTP test doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers must be awaited. */
import { expect, test } from "bun:test";

import type { RawResponse } from "@waslaeuftin/cinema-providers/internal/fetchText";
import type { CinemaxxVueFilm } from "@waslaeuftin/cinema-providers/internal/providers/cinemaxx-vue/getCinemaxxVueMovies";
import {
  createCinemaxxVueClient,
  createMyVueClient,
  createTheSpaceClient,
  parseCinemaxxVueFilms,
  parseMyVueFilms,
} from "@waslaeuftin/cinema-providers/internal/providers/cinemaxx-vue/getCinemaxxVueMovies";

const fixture = (): CinemaxxVueFilm[] => [
  {
    filmTitle: "Film",
    originalTitle: "Original Film",
    filmAttributes: [{ name: "Preview" }],
    showingGroups: [
      {
        sessions: [
          {
            sessionId: "27874",
            showTimeWithTimeZone: "2026-12-16T00:01:00+01:00",
            bookingUrl: "/buchtickets/zusammenfassung/1931/HO00001610/27874",
            screenName: "Kino 01",
            attributes: [{ name: "OV" }, { name: "3D" }, { name: "OV" }],
          },
        ],
      },
    ],
  },
];
const response = (result: unknown): RawResponse => ({
  status: 200,
  body: JSON.stringify({ result }),
});

test("The Space binds Italian booking links to the venue and Rome offset", async () => {
  const films = fixture();
  const session = films[0]!.showingGroups[0]!.sessions[0]!;
  session.bookingUrl =
    "https://thespacecinema.it/prenotare-il-biglietto/summary/1003/HO00001610/27874";
  const client = createTheSpaceClient(async (url) => {
    expect(new URL(url).origin).toBe("https://www.thespacecinema.it");
    if (url.endsWith("/auth/token"))
      return { ...response({}), cookies: ["guest=test"] };
    return response(films);
  });
  const result = await client.getMovies(42, 1003);
  expect(result.completeCinemaPrograms).toEqual([]);
  expect(result.showings[0]).toMatchObject({
    provider: "TheSpace",
    cinemaId: 42,
    providerSessionId: "27874",
    dateTime: new Date("2026-12-15T23:01:00Z"),
    bookingUrl:
      "https://www.thespacecinema.it/prenotare-il-biglietto/summary/1003/HO00001610/27874",
  });
  await expect(client.getMovies(42, 1004)).rejects.toThrow("wrong cinema");
  session.showTimeWithTimeZone = "2026-07-15T12:00:00+01:00";
  await expect(client.getMovies(42, 1003)).rejects.toThrow(
    "invalid zoned time",
  );
});

test("identity evidence retains fetched director and runtime on movies and showings", async () => {
  const client = createCinemaxxVueClient(async (url) => {
    if (url.endsWith("/auth/token"))
      return { ...response({}), cookies: ["guest=test"] };
    return response(
      fixture().map((film) => ({
        ...film,
        director: "  Fatih Akin  ",
        runningTime: 106,
        isDurationUnknown: false,
        releaseDate: "2026-11-05T00:00:00",
      })),
    );
  });
  const catalog = await client.getMovies(1490, 1931);
  expect(catalog.movies[0]).toMatchObject({
    providerFilmId: "HO00001610",
    evidence: {
      originalTitle: "Original Film",
      director: "Fatih Akin",
      runtimeMinutes: 106,
    },
  });
  expect(catalog.showings[0]?.evidence).toEqual({
    originalTitle: "Original Film",
    director: "Fatih Akin",
    runtimeMinutes: 106,
    catalogReleaseDate: "2026-11-05",
  });
});

test("Vue exposes catalogue fallback and only explicit visible booking data", () => {
  const films = fixture();
  Object.assign(films[0]!, {
    cast: " Actor One, Actor Two ",
    releaseDate: "2026-11-05T00:00:00",
    synopsisShort: "<p>A &amp; B</p>",
    posterImageSrc: "https://www.cinemaxx.de/poster.jpg",
    genres: ["Drama"],
    certificate: { name: "FSK 12" },
  });
  const session = films[0]!.showingGroups[0]!.sessions[0]!;
  Object.assign(session, {
    formattedPrice: "12,99 €",
    isPriceVisible: true,
    isSoldOut: false,
    isBookingAvailable: true,
    endTime: "2026-12-16T02:30:00",
  });
  const catalog = parseCinemaxxVueFilms(1490, 1931, films);
  expect(catalog.movies[0]?.evidence).toEqual(catalog.showings[0]?.evidence);
  expect(catalog.movies[0]?.evidence).toMatchObject({
    cast: ["Actor One", "Actor Two"],
    catalogReleaseDate: "2026-11-05",
  });
  expect(catalog.movies[0]?.sourceMetadata).toEqual({
    fallback: {
      overview: "A & B",
      posterUrl: "https://www.cinemaxx.de/poster.jpg",
      genres: "Drama",
      certification: "FSK 12",
    },
  });
  expect(catalog.showings[0]?.sourceMetadata).toEqual({
    booking: {
      price: "12,99 €",
      soldOut: false,
      bookable: true,
      endsAt: "2026-12-16T02:30:00+01:00",
    },
  });
  session.isPriceVisible = false;
  session.endTime = "invalid";
  session.isSoldOut = true;
  session.isBookingAvailable = false;
  expect(
    parseCinemaxxVueFilms(1490, 1931, films).showings[0]?.sourceMetadata,
  ).toEqual({ booking: { soldOut: true, bookable: false } });
});

test("Vue local end times use the end's timezone across DST and omit invalid dates", () => {
  const films = fixture();
  const session = films[0]!.showingGroups[0]!.sessions[0]!;
  session.showTimeWithTimeZone = "2026-03-29T00:30:00+01:00";
  session.endTime = "2026-03-29T04:00:00";
  expect(
    parseCinemaxxVueFilms(1490, 1931, films).showings[0]?.sourceMetadata,
  ).toEqual({ booking: { endsAt: "2026-03-29T04:00:00+02:00" } });
  session.endTime = "2026-03-29T02:30:00";
  films[0]!.releaseDate = "2026-02-30T00:00:00";
  films[0]!.posterImageSrc = "http://www.cinemaxx.de/poster.jpg";
  const catalog = parseCinemaxxVueFilms(1490, 1931, films);
  expect(catalog.showings[0]?.sourceMetadata).toBeUndefined();
  expect(catalog.movies[0]?.evidence).not.toHaveProperty("catalogReleaseDate");
  expect(catalog.movies[0]?.sourceMetadata).toBeUndefined();
  session.showTimeWithTimeZone = "2026-10-25T00:30:00+02:00";
  session.endTime = "2026-10-25T02:30:00";
  expect(
    parseCinemaxxVueFilms(1490, 1931, films).showings[0]?.sourceMetadata,
  ).toBeUndefined();
});

test("identity evidence: cinemaxx omits unknown, invalid and missing optional values", async () => {
  for (const metadata of [
    {},
    { director: " \t ", runningTime: 0 },
    { director: 123, runningTime: "106" },
    { director: null, runningTime: -1 },
    { runningTime: 106.5 },
    { runningTime: 106, isDurationUnknown: true },
    { runningTime: 1e20 },
  ]) {
    const client = createCinemaxxVueClient(async (url) => {
      if (url.endsWith("/auth/token"))
        return { ...response({}), cookies: ["guest=test"] };
      return response(
        fixture().map((film) => ({ ...film, originalTitle: " ", ...metadata })),
      );
    });
    const catalog = await client.getMovies(1490, 1931);
    expect(catalog.movies).toHaveLength(1);
    expect(catalog.showings).toHaveLength(1);
    expect(catalog.movies[0]?.evidence).toBeUndefined();
    expect(catalog.showings[0]?.evidence).toBeUndefined();
  }
});

test("direct sessions use zoned time, booking URL, and distinct attributes", () => {
  const films = fixture();
  films[0]!.showingGroups.push(films[0]!.showingGroups[0]!);
  const catalog = parseCinemaxxVueFilms(1490, 1931, films);
  expect(catalog.provider).toBe("CinemaxxVue");
  expect(catalog.movies).toEqual([
    {
      cinemaId: 1490,
      name: "Film",
      provider: "CinemaxxVue",
      providerFilmId: "HO00001610",
      evidence: { originalTitle: "Original Film" },
    },
  ]);
  expect(catalog.showings).toHaveLength(1);
  expect(catalog.showings[0]).toEqual({
    cinemaId: 1490,
    movieName: "Film",
    provider: "CinemaxxVue",
    providerFilmId: "HO00001610",
    providerSessionId: "27874",
    evidence: { originalTitle: "Original Film" },
    dateTime: new Date("2026-12-15T23:01:00Z"),
    bookingUrl:
      "https://www.cinemaxx.de/buchtickets/zusammenfassung/1931/HO00001610/27874",
    showingAdditionalData: ["Kino 01", "OV", "3D", "Preview"],
  });
});

test("visible session prices are independent of sales, sold out takes priority", () => {
  const films = fixture();
  const session = films[0]!.showingGroups[0]!.sessions[0]!;
  const labels = () =>
    parseCinemaxxVueFilms(1490, 1931, films).showings[0]?.showingAdditionalData;
  session.isBookingAvailable = true;
  session.formattedPrice = "11,99 €";
  session.isPriceVisible = false;
  expect(labels()).toContain("Online buchbar");
  expect(labels()).not.toContain("Ticketpreis: 11,99 €");
  session.isSoldOut = true;
  session.isPriceVisible = true;
  expect(labels()).toContain("Ausverkauft");
  expect(labels()).not.toContain("Online buchbar");
  expect(labels()).toContain("Ticketpreis: 11,99 €");
});

test("retains distinct provider films sharing the same display title", () => {
  const films = [...fixture(), ...fixture()];
  films[1]!.originalTitle = "Another Film";
  const session = films[1]!.showingGroups[0]!.sessions[0]!;
  session.sessionId = "27875";
  session.bookingUrl = "/buchtickets/zusammenfassung/1931/HO00001611/27875";
  const catalog = parseCinemaxxVueFilms(1490, 1931, films);
  expect(catalog.movies).toHaveLength(2);
  expect(catalog.movies.map((movie) => movie.providerFilmId)).toEqual([
    "HO00001610",
    "HO00001611",
  ]);
  expect(catalog.showings[1]?.evidence).toEqual({
    originalTitle: "Another Film",
  });
});

test("same film and time in two auditoriums retains both sessions and rejects inconsistent duplicates", () => {
  const films = fixture();
  const first = films[0]!.showingGroups[0]!.sessions[0]!;
  films[0]!.showingGroups[0]!.sessions.push({
    ...first,
    sessionId: "27875",
    screenName: "Kino 02",
    bookingUrl: "/buchtickets/zusammenfassung/1931/HO00001610/27875",
  });
  expect(
    parseCinemaxxVueFilms(1490, 1931, films).showings.map(
      (showing) => showing.providerSessionId,
    ),
  ).toEqual(["27874", "27875"]);
  films[0]!.showingGroups[0]!.sessions.push({
    ...first,
    screenName: "Conflicting room",
  });
  expect(() => parseCinemaxxVueFilms(1490, 1931, films)).toThrow(
    "conflicting session",
  );
});

test("valid empty API results carry coverage, unlike broken result objects", async () => {
  const catalog = parseCinemaxxVueFilms(1490, 1931, []);
  expect(catalog.showings).toEqual([]);
  expect(catalog.fetchedCinemaIds).toEqual([1490]);
  expect(catalog.cinemaSourceKeys).toEqual({ 1490: "1931" });
  expect(catalog.completeCinemaPrograms).toHaveLength(1);
  expect(catalog.completeCinemaPrograms?.[0]?.cinemaId).toBe(1490);
  expect(catalog.completeCinemaPrograms?.[0]?.from).toBeInstanceOf(Date);
  const client = createCinemaxxVueClient(async (url) =>
    url.endsWith("/auth/token")
      ? { ...response({}), cookies: ["guest=test"] }
      : response({}),
  );
  await expect(client.getMovies(1490, 1931)).rejects.toThrow();
});

test("summer time is independent of the host timezone", () => {
  const films = fixture();
  films[0]!.showingGroups[0]!.sessions[0]!.showTimeWithTimeZone =
    "2026-07-06T20:00:00+02:00";
  expect(
    parseCinemaxxVueFilms(
      1490,
      1931,
      films,
    ).showings[0]!.dateTime.toISOString(),
  ).toBe("2026-07-06T18:00:00.000Z");
});

test("rejects missing timezone and booking links for other cinemas", () => {
  const films = fixture();
  const session = films[0]!.showingGroups[0]!.sessions[0]!;
  session.showTimeWithTimeZone = "2026-12-16T00:01:00";
  expect(() => parseCinemaxxVueFilms(1490, 1931, films)).toThrow(
    "invalid zoned time",
  );
  session.showTimeWithTimeZone += "+01:00";
  session.bookingUrl = "/buchtickets/zusammenfassung/1107/HO00001610/27874";
  expect(() => parseCinemaxxVueFilms(1490, 1931, films)).toThrow(
    "wrong cinema",
  );
});

test("refreshes schedules instead of caching them and reuses guest cookies", async () => {
  let auths = 0;
  let requests = 0;
  const client = createCinemaxxVueClient(async (url, headers, method) => {
    if (url.endsWith("/auth/token")) {
      expect(method).toBe("POST");
      auths++;
      return { ...response({}), cookies: ["guest=test; HttpOnly; Path=/"] };
    }
    expect(headers.Cookie).toBe("guest=test");
    requests++;
    const films = fixture();
    films[0]!.filmTitle = `Film ${requests}`;
    return response(films);
  });
  expect((await client.getMovies(1490, 1931)).movies[0]!.name).toBe("Film 1");
  expect((await client.getMovies(1490, 1931)).movies[0]!.name).toBe("Film 2");
  expect(auths).toBe(1);
  expect(requests).toBe(2);
});

test("renews expired guest authentication once", async () => {
  let auths = 0;
  let attempts = 0;
  const client = createCinemaxxVueClient(async (url) => {
    if (url.endsWith("/auth/token"))
      return { ...response({}), cookies: [`guest=${++auths}`] };
    return ++attempts === 1 ? { status: 401, body: "" } : response(fixture());
  });
  expect((await client.getMovies(1490, 1931)).showings).toHaveLength(1);
  expect(auths).toBe(2);
});

test("fails closed on provider errors, malformed data, and unavailable guest cookies", async () => {
  for (const body of [
    "<html>upstream error</html>",
    JSON.stringify({ result: null, errorMessage: "Unavailable" }),
  ]) {
    const client = createCinemaxxVueClient(async () => ({ status: 200, body }));
    await expect(client.getCinemas()).rejects.toThrow();
  }
  const client = createCinemaxxVueClient(async () => response({}));
  await expect(client.getMovies(1490, 1931)).rejects.toThrow("no cookies");
});

test("recovers a missing API title from the official film page", async () => {
  const client = createCinemaxxVueClient(async (url) => {
    if (url.endsWith("/auth/token"))
      return { ...response({}), cookies: ["guest=test"] };
    if (url.endsWith("/film/robu-404"))
      return { status: 200, body: "<title>  Robu *404* | CinemaxX  </title>" };
    const films = fixture();
    films[0]!.filmTitle = "";
    films[0]!.originalTitle = undefined;
    films[0]!.filmUrl = "https://www.cinemaxx.de/film/robu-404";
    return response(films);
  });
  const catalog = await client.getMovies(1490, 1931);
  expect(catalog.movies[0]!.name).toBe("  Robu *404* | CinemaxX  ");
  expect(catalog.showings[0]!.movieName).toBe("  Robu *404* | CinemaxX  ");
});

test("preserves API and fallback original titles with source whitespace", async () => {
  for (const filmTitle of ["  *Film*  ", " \t "]) {
    const client = createCinemaxxVueClient(async (url) => {
      if (url.endsWith("/auth/token"))
        return { ...response({}), cookies: ["guest=test"] };
      const films = fixture();
      films[0]!.filmTitle = filmTitle;
      films[0]!.originalTitle = "  Original *Film*  ";
      return response(films);
    });
    const catalog = await client.getMovies(1490, 1931);
    const expected = filmTitle.trim() ? filmTitle : "  Original *Film*  ";
    expect(catalog.movies[0]!.name).toBe(expected);
    expect(catalog.showings[0]!.movieName).toBe(expected);
    expect(catalog.movies[0]!.evidence?.originalTitle).toBe(
      "  Original *Film*  ",
    );
    expect(catalog.showings[0]!.evidence?.originalTitle).toBe(
      "  Original *Film*  ",
    );
  }
});

test("rejects blank API titles and film pages without a semantic title", async () => {
  const films = fixture();
  films[0]!.filmTitle = " \t ";
  expect(() => parseCinemaxxVueFilms(1490, 1931, films)).toThrow(
    "empty film title",
  );
  for (const title of [" \t ", " CinemaxX ", " | CinemaxX "]) {
    const client = createCinemaxxVueClient(async (url) => {
      if (url.endsWith("/auth/token"))
        return { ...response({}), cookies: ["guest=test"] };
      if (url.endsWith("/film/empty"))
        return { status: 200, body: `<title>${title}</title>` };
      films[0]!.originalTitle = " ";
      films[0]!.filmUrl = "/film/empty";
      return response(films);
    });
    await expect(client.getMovies(1490, 1931)).rejects.toThrow("missing title");
  }
});

// Reduced from the UK guest API shape for Accrington (10051).
const ukFixture = (): CinemaxxVueFilm[] => [
  {
    filmId: "HO00020262",
    filmTitle: "Avengers: Doomsday",
    originalTitle: "Avengers: Doomsday",
    filmUrl: "https://www.myvue.com/film/avengers-doomsday",
    filmAttributes: [{ name: "3D" }],
    director: "Anthony Russo, Joe Russo",
    runningTime: 151,
    releaseDate: "2026-12-18T00:00:00",
    certificate: { name: "12a" },
    synopsisShort: "<p>Heroes &amp; villains</p>",
    showingGroups: [
      {
        sessions: [
          {
            sessionId: "142208",
            bookingUrl: "/book-tickets/summary/10051/HO00020262/142208",
            showTimeWithTimeZone: "2026-12-28T20:30:00+00:00",
            endTime: "2026-12-28T23:25:00",
            formattedPrice: "£4.99",
            isPriceVisible: true,
            isSoldOut: false,
            isBookingAvailable: true,
            attributes: [{ name: "English" }, { name: "3D" }],
            screenName: "Screen 3",
          },
        ],
      },
    ],
  },
];

test("MyVue maps UK movies, session IDs, booking metadata and coverage independently", () => {
  const catalog = parseMyVueFilms(42, 10051, ukFixture());
  expect(catalog).toMatchObject({
    provider: "MyVue",
    fetchedCinemaIds: [42],
    cinemaSourceKeys: { 42: "10051" },
    completeCinemaPrograms: [{ cinemaId: 42 }],
  });
  expect(catalog.movies).toHaveLength(1);
  expect(catalog.movies[0]).toMatchObject({
    cinemaId: 42,
    provider: "MyVue",
    providerFilmId: "HO00020262",
    name: "Avengers: Doomsday",
    evidence: {
      originalTitle: "Avengers: Doomsday",
      director: "Anthony Russo, Joe Russo",
      runtimeMinutes: 151,
      catalogReleaseDate: "2026-12-18",
    },
    sourceMetadata: {
      fallback: { overview: "Heroes & villains", certification: "12a" },
    },
  });
  expect(catalog.showings).toHaveLength(1);
  expect(catalog.showings[0]).toMatchObject({
    cinemaId: 42,
    provider: "MyVue",
    providerFilmId: "HO00020262",
    providerSessionId: "142208",
    dateTime: new Date("2026-12-28T20:30:00Z"),
    bookingUrl:
      "https://www.myvue.com/book-tickets/summary/10051/HO00020262/142208",
    showingAdditionalData: ["Screen 3", "English", "3D", "Online buchbar"],
    sourceMetadata: {
      booking: {
        price: "£4.99",
        soldOut: false,
        bookable: true,
        endsAt: "2026-12-28T23:25:00Z",
      },
    },
  });
  expect(catalog.showings[0]?.evidence).toEqual(catalog.movies[0]?.evidence);
  expect(parseMyVueFilms(42, 10051, []).showings).toEqual([]);
});

test("MyVue start offsets must match London, including both autumn occurrences", () => {
  const films = ukFixture();
  const session = films[0]!.showingGroups[0]!.sessions[0]!;
  for (const [time, instant] of [
    ["2026-07-06T20:00:00+01:00", "2026-07-06T19:00:00Z"],
    ["2026-12-28T20:30:00Z", "2026-12-28T20:30:00Z"],
    ["2026-03-29T00:30:00+00:00", "2026-03-29T00:30:00Z"],
    ["2026-03-29T02:30:00+01:00", "2026-03-29T01:30:00Z"],
    ["2026-10-25T01:30:00+01:00", "2026-10-25T00:30:00Z"],
    ["2026-10-25T01:30:00+00:00", "2026-10-25T01:30:00Z"],
  ] as const) {
    session.showTimeWithTimeZone = time;
    expect(parseMyVueFilms(42, 10051, films).showings[0]?.dateTime).toEqual(
      new Date(instant),
    );
  }
  for (const time of [
    "2026-07-06T20:00:00+00:00",
    "2026-12-28T20:30:00+01:00",
    "2026-03-29T01:30:00+00:00",
    "2026-03-29T01:30:00+01:00",
    "2026-10-25T02:30:00+01:00",
    "2026-12-28T20:30:00",
    "2026-02-30T20:30:00+00:00",
  ]) {
    session.showTimeWithTimeZone = time;
    expect(() => parseMyVueFilms(42, 10051, films)).toThrow(
      "invalid zoned time",
    );
  }
});

test("MyVue optional end times use London and omit invalid, ambiguous or earlier values", () => {
  const films = ukFixture();
  const session = films[0]!.showingGroups[0]!.sessions[0]!;
  session.showTimeWithTimeZone = "2026-03-29T00:30:00+00:00";
  session.endTime = "2026-03-29T03:00:00";
  expect(
    parseMyVueFilms(42, 10051, films).showings[0]?.sourceMetadata?.booking,
  ).toEqual({
    price: "£4.99",
    soldOut: false,
    bookable: true,
    endsAt: "2026-03-29T03:00:00+01:00",
  });
  for (const endTime of [
    "2026-03-29T01:30:00",
    "2026-10-25T01:30:00",
    "2026-02-30T23:00:00",
    "2026-03-29T00:30:00",
    "2026-03-28T23:30:00",
    "2026-03-29T03:00:00+01:00",
    "invalid",
  ]) {
    session.endTime = endTime;
    expect(
      parseMyVueFilms(42, 10051, films).showings[0]?.sourceMetadata?.booking,
    ).toEqual({ price: "£4.99", soldOut: false, bookable: true });
  }
});

test("MyVue rejects cross-origin, wrong venue/film/session and non-UK booking URLs", () => {
  const films = ukFixture();
  const session = films[0]!.showingGroups[0]!.sessions[0]!;
  for (const bookingUrl of [
    "https://www.cinemaxx.de/book-tickets/summary/10051/HO00020262/142208",
    "https://www.myvue.com.evil.test/book-tickets/summary/10051/HO00020262/142208",
    "https://user:pass@www.myvue.com/book-tickets/summary/10051/HO00020262/142208",
    "/buchtickets/zusammenfassung/10051/HO00020262/142208",
    "/book-tickets/summary/10052/HO00020262/142208",
    "/book-tickets/summary/10051/HO00020263/142208",
    "/book-tickets/summary/10051/HO00020262/142209",
    "/book-tickets/summary/10051//142208",
    "/book-tickets/summary/10051/HO00020262/142208/extra",
  ]) {
    session.bookingUrl = bookingUrl;
    expect(() => parseMyVueFilms(42, 10051, films)).toThrow("wrong cinema");
  }
  session.sessionId = " ";
  expect(() => parseMyVueFilms(42, 10051, films)).toThrow("missing session");
});

test("MyVue retains simultaneous distinct sessions, deduplicates exact copies and rejects conflicts", () => {
  const films = ukFixture();
  const group = films[0]!.showingGroups[0]!;
  const first = group.sessions[0]!;
  group.sessions.push({ ...first });
  group.sessions.push({
    ...first,
    sessionId: "142209",
    screenName: "Screen 2",
    bookingUrl: "/book-tickets/summary/10051/HO00020262/142209",
  });
  expect(
    parseMyVueFilms(42, 10051, films).showings.map(
      (showing) => showing.providerSessionId,
    ),
  ).toEqual(["142208", "142209"]);
  group.sessions.push({ ...first, screenName: "Conflicting screen" });
  expect(() => parseMyVueFilms(42, 10051, films)).toThrow(
    "conflicting session",
  );
});

test("MyVue guest cookies are scoped to the client and never shared with Germany or discovery", async () => {
  const auths = new Map<string, number>();
  const requests = new Map<string, number>();
  const request = async (
    url: string,
    headers: Record<string, string>,
    method?: string,
  ) => {
    const { origin, pathname } = new URL(url);
    if (pathname.endsWith("/auth/token")) {
      expect(method).toBe("POST");
      expect(headers.Cookie).toBeUndefined();
      const count = (auths.get(origin) ?? 0) + 1;
      auths.set(origin, count);
      return {
        ...response({}),
        cookies: [`guest=${origin}-${count}; HttpOnly; Path=/`],
      };
    }
    if (pathname.endsWith("/showings/cinemas")) {
      expect(headers.Cookie).toBeUndefined();
      return response([
        {
          cinemas: [
            {
              cinemaId: "10051",
              cinemaName: "Accrington",
              fullName: "Accrington - The Viaduct",
            },
          ],
        },
      ]);
    }
    expect(headers.Cookie).toBe(`guest=${origin}-${auths.get(origin)}`);
    const count = (requests.get(origin) ?? 0) + 1;
    requests.set(origin, count);
    const films = origin === "https://www.myvue.com" ? ukFixture() : fixture();
    films[0]!.filmTitle = `Refresh ${count}`;
    return response(films);
  };
  const uk = createMyVueClient(request);
  const de = createCinemaxxVueClient(request);
  expect(await uk.getCinemas()).toEqual([
    {
      cinemaId: "10051",
      cinemaName: "Accrington",
      fullName: "Accrington - The Viaduct",
    },
  ]);
  const catalogs = await Promise.all([
    uk.getMovies(42, 10051),
    uk.getMovies(43, 10051),
    de.getMovies(1490, 1931),
  ]);
  expect(catalogs.map((catalog) => catalog.provider)).toEqual([
    "MyVue",
    "MyVue",
    "CinemaxxVue",
  ]);
  expect((await uk.getMovies(42, 10051)).movies[0]?.name).toBe("Refresh 3");
  expect(auths.get("https://www.myvue.com")).toBe(1);
  expect(auths.get("https://www.cinemaxx.de")).toBe(1);
  await createMyVueClient(request).getMovies(42, 10051);
  expect(auths.get("https://www.myvue.com")).toBe(2);
});

test("MyVue retries expired guest authentication only once and rejects malformed responses", async () => {
  for (const alwaysUnauthorized of [false, true]) {
    let auths = 0;
    let attempts = 0;
    const client = createMyVueClient(async (url) => {
      if (url.endsWith("/auth/token"))
        return { ...response({}), cookies: [`guest=${++auths}`] };
      attempts++;
      return alwaysUnauthorized || attempts === 1
        ? { status: 401, body: "" }
        : response(ukFixture());
    });
    if (alwaysUnauthorized)
      await expect(client.getMovies(42, 10051)).rejects.toThrow();
    else expect((await client.getMovies(42, 10051)).showings).toHaveLength(1);
    expect(auths).toBe(2);
    expect(attempts).toBe(2);
  }
  for (const body of [
    "invalid",
    JSON.stringify({ result: null }),
    JSON.stringify({ result: {} }),
  ]) {
    const client = createMyVueClient(async (url) =>
      url.endsWith("/auth/token")
        ? { ...response({}), cookies: ["guest=test"] }
        : { status: 200, body },
    );
    await expect(client.getMovies(42, 10051)).rejects.toThrow();
  }
});

test("MyVue recovers missing guest titles using the UK page suffix and never fetches external pages", async () => {
  for (const title of [
    "  Avengers Doomsday | Vue Cinema Times &amp; Book Tickets | Vue  ",
    "Avengers Doomsday | Vue",
  ]) {
    let pages = 0;
    const client = createMyVueClient(async (url, headers) => {
      expect(new URL(url).origin).toBe("https://www.myvue.com");
      if (url.endsWith("/auth/token"))
        return { ...response({}), cookies: ["guest=test"] };
      if (url.includes("/film/")) {
        expect(headers.Cookie).toBeUndefined();
        pages++;
        return { status: 200, body: `<title>${title}</title>` };
      }
      const films = ukFixture();
      films[0]!.filmTitle = "";
      films[0]!.originalTitle = " ";
      return response([...films, ...structuredClone(films)]);
    });
    const catalog = await client.getMovies(42, 10051);
    expect(catalog.movies[0]?.name).toBe("Avengers Doomsday");
    expect(catalog.showings[0]?.movieName).toBe("Avengers Doomsday");
    expect(pages).toBe(1);
  }
  for (const filmUrl of [
    "https://www.cinemaxx.de/film/test",
    "https://evil.test/film/test",
    "https://user:pass@www.myvue.com/film/test",
    "/cinema/accrington",
  ]) {
    const client = createMyVueClient(async (url) => {
      if (url.endsWith("/auth/token"))
        return { ...response({}), cookies: ["guest=test"] };
      expect(url).toContain("/showings/cinemas/10051/films");
      const films = ukFixture();
      Object.assign(films[0]!, { filmTitle: "", originalTitle: "", filmUrl });
      return response(films);
    });
    await expect(client.getMovies(42, 10051)).rejects.toThrow("missing title");
  }
});

test("MyVue rejects brand-only guest page titles", async () => {
  for (const title of [
    "",
    "Vue",
    "MyVue",
    "| Vue",
    "Vue Cinema Times &amp; Book Tickets | Vue",
    " | Vue Cinema Times &amp; Book Tickets | Vue",
  ]) {
    const client = createMyVueClient(async (url) => {
      if (url.endsWith("/auth/token"))
        return { ...response({}), cookies: ["guest=test"] };
      if (url.includes("/film/"))
        return { status: 200, body: `<title>${title}</title>` };
      const films = ukFixture();
      Object.assign(films[0]!, { filmTitle: "", originalTitle: "" });
      return response(films);
    });
    await expect(client.getMovies(42, 10051)).rejects.toThrow("missing title");
  }
});
