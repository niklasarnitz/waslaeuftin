/* eslint-disable @typescript-eslint/require-await -- HTTP fixture doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { expect, test } from "bun:test";

import {
  getWebticMovies,
  isWebticTicketWithdrawn,
} from "../src/providers/webtic/getWebticMovies";

const performance = (overrides: Record<string, unknown> = {}) => ({
  PerformanceId: 22250,
  Time: "00:30",
  Screen: "SALA 9",
  ScreenId: 241,
  StartTime: "2027-01-01T00:30:00",
  ...overrides,
});
const event = (overrides: Record<string, unknown> = {}) => ({
  EventId: 834,
  Title: "Film &amp; amici",
  OriginalTitle: "Original film",
  Type: "CINEMA",
  IsStreaming: false,
  Duration: "02:31",
  Year: "2026",
  Director: "Director",
  Actors: "Actor One, Actor Two",
  Description: "<p>Synopsis<br>text</p>",
  Category: "Avventura",
  MovieId: "https://youtu.be/abcd1234567",
  TitleId: "14275",
  Picture: "HandlerLocandinaEx.ashx?idcinema=6122&idevento=834",
  Properties: ["2D", "EN"],
  EventProperties: [
    { EventProperty: "EN", EventPropertyCategory: "LANGUAGE" },
    { EventProperty: "6+", EventPropertyCategory: "RATING" },
  ],
  Days: [{ Day: "2026-12-31T00:00:00", Performances: [performance()] }],
  ...overrides,
});
const payload = (events: unknown[] = [event()], localId = 6122) => ({
  userdata: { StatusOk: true },
  DS: { Scheduling: { LocalId: localId, Events: events } },
});
const request =
  (data: unknown, status = 200) =>
  async () => ({
    status,
    text: async () => JSON.stringify(data),
  });

test("Webtic uses the universal central LocalId API, with native metadata and scoped IDs", async () => {
  const catalog = await getWebticMovies(42, "6122", async (url, init) => {
    expect(url).toBe(
      "https://secure.webtic.it/api/wtjsonservices.ashx?wtid=getFullScheduling&localid=6122",
    );
    expect(init?.redirect).toBe("error");
    return request(payload())();
  });
  expect(catalog.provider).toBe("Webtic");
  expect(catalog.movies).toMatchObject([
    {
      cinemaId: 42,
      name: "Film & amici",
      providerFilmId: "6122:834",
      evidence: {
        originalTitle: "Original film",
        director: "Director",
        cast: ["Actor One", "Actor Two"],
        productionYear: 2026,
        runtimeMinutes: 151,
        youtubeTrailerIds: ["abcd1234567"],
      },
      sourceMetadata: {
        titleId: "14275",
        fallback: {
          overview: "Synopsis text",
          certification: "6+",
          genres: "Avventura",
          posterUrl:
            "https://secure.webtic.it/api/HandlerLocandinaEx.ashx?idcinema=6122&idevento=834",
        },
      },
    },
  ]);
  expect(catalog.showings).toMatchObject([
    {
      provider: "Webtic",
      providerFilmId: "6122:834",
      providerSessionId: "6122:22250",
      dateTime: new Date("2026-12-31T23:30:00Z"),
      showingAdditionalData: ["SALA 9", "2D", "EN", "6+"],
      bookingUrl:
        "https://secure.webtic.it/angwt/webtic.aspx?lid=6122&lng=it#/shoppingmode/it/0/6122/834/22250",
      evidence: catalog.movies[0]?.evidence,
    },
  ]);
  expect(catalog.completeCinemaPrograms).toBeUndefined();
});

test("Webtic keeps same-title events and simultaneous rooms; exact duplicate sessions collapse", async () => {
  const catalog = await getWebticMovies(
    42,
    "5085",
    request(
      payload(
        [
          event({ Days: [{ Performances: [performance(), performance()] }] }),
          event({
            EventId: 835,
            Days: [
              {
                Performances: [
                  performance({ PerformanceId: 22251, Screen: "SALA 1" }),
                ],
              },
            ],
          }),
          event({ Type: "THEATRE" }),
          event({ IsStreaming: true }),
        ],
        5085,
      ),
    ),
  );
  expect(catalog.movies).toHaveLength(2);
  expect(catalog.showings).toHaveLength(2);
  expect(catalog.movies.map((movie) => movie.providerFilmId)).toEqual([
    "5085:834",
    "5085:835",
  ]);
});

test("Webtic uses actual StartTime (not cinema Day/Time), Rome DST, and ScreenName", async () => {
  for (const [start, expected] of [
    ["2027-07-01T00:30:00", "2027-06-30T22:30:00.000Z"],
    ["2027-01-01T00:30:00+01:00", "2026-12-31T23:30:00.000Z"],
    ["2027-07-01T00:30:00Z", "2027-07-01T00:30:00.000Z"],
  ]) {
    const catalog = await getWebticMovies(
      42,
      "5343",
      request(
        payload(
          [
            event({
              Days: [
                {
                  Day: "2026-12-31",
                  Performances: [
                    performance({ StartTime: start, ScreenName: "Named room" }),
                  ],
                },
              ],
            }),
          ],
          5343,
        ),
      ),
    );
    expect(catalog.showings[0]?.dateTime.toISOString()).toBe(expected);
    expect(catalog.showings[0]?.showingAdditionalData).toContain("Named room");
  }
});

test("Webtic ignores absent/invalid optional metadata and does not reinterpret MovieId or TitleId", async () => {
  const catalog = await getWebticMovies(
    42,
    "6122",
    request(
      payload([
        event({
          OriginalTitle: null,
          Director: null,
          Actors: null,
          Duration: "bad",
          Year: "unknown",
          MovieId: "12345",
          Picture: "javascript:alert(1)",
          TitleId: "98765",
        }),
      ]),
    ),
  );
  expect(catalog.movies[0]?.evidence).toBeUndefined();
  expect(catalog.movies[0]?.sourceMetadata?.fallback).not.toHaveProperty(
    "posterUrl",
  );
  expect(catalog.showings).toHaveLength(1);
  expect(catalog.movies[0]?.providerFilmId).toBe("6122:834");
});

test("Webtic rejects HTTP/API errors, foreign venues, and unrecognised envelopes", async () => {
  for (const data of [
    { userdata: { StatusOk: false } },
    {},
    payload([], 5085),
    {
      userdata: { StatusOk: true },
      DS: { Scheduling: { LocalId: 6122, Events: null } },
    },
  ])
    await expect(getWebticMovies(42, "6122", request(data))).rejects.toThrow();
  await expect(
    getWebticMovies(42, "6122", request(payload(), 503)),
  ).rejects.toThrow("HTTP 503");
  await expect(
    getWebticMovies(42, "6122", async () => ({
      status: 200,
      text: async () => "<html>blocked</html>",
    })),
  ).rejects.toThrow();
});

test("Webtic rejects malformed session identities/times and conflicting reused IDs", async () => {
  for (const invalid of [
    performance({ PerformanceId: null }),
    performance({ StartTime: "2027-02-30T20:00:00" }),
    performance({ StartTime: "2027-03-28T02:30:00" }),
    performance({ StartTime: "2027-10-31T02:30:00" }),
    performance({ StartTime: undefined }),
  ])
    await expect(
      getWebticMovies(
        42,
        "6122",
        request(payload([event({ Days: [{ Performances: [invalid] }] })])),
      ),
    ).rejects.toThrow();
  await expect(
    getWebticMovies(
      42,
      "6122",
      request(payload([event(), event({ EventId: 835 })])),
    ),
  ).rejects.toThrow("conflicting performance");
});

test("Webtic never declares empty or partial feeds safe for replacement", async () => {
  const empty = await getWebticMovies(42, "6122", request(payload([])));
  expect(empty.movies).toEqual([]);
  expect(empty.showings).toEqual([]);
  expect(empty.completeCinemaPrograms).toBeUndefined();
  await expect(
    getWebticMovies(42, "6122", request(payload([event({ Days: null })]))),
  ).rejects.toThrow();
});

test("Webtic preserves Arcadia negative performance IDs without inventing checkout availability", async () => {
  const catalog = await getWebticMovies(
    42,
    "5085",
    request(
      payload(
        [
          event({
            Days: [{ Performances: [performance({ PerformanceId: -133122 })] }],
          }),
        ],
        5085,
      ),
    ),
  );
  expect(catalog.showings[0]?.providerSessionId).toBe("5085:-133122");
  expect(catalog.showings[0]?.bookingUrl).toBeUndefined();
});

test("Webtic rejects invalid configuration before making any network request", async () => {
  for (const mapping of [
    "0",
    "-1",
    "6122.0",
    "notorious:6122",
    "6122&localid=5085",
    " 6122",
    "9007199254740993",
  ])
    await expect(
      getWebticMovies(42, mapping, async () => {
        throw new Error("unexpected network");
      }),
    ).rejects.toThrow("invalid native ID");
});

test("Webtic withdraws a ticket only when it is unknown or moved", async () => {
  const lookup = (Performance: Record<string, unknown>, status = 200) =>
    isWebticTicketWithdrawn(
      "6122:834",
      "6122:22250",
      new Date("2026-12-31T23:30:00Z"),
      request({ DS: { Performance } }, status),
    );
  const found = {
    StatusOk: true,
    PerformanceId: 22250,
    StartTime: "2027-01-01T00:30:00",
  };
  const failed = (Message: string) => ({ StatusOk: false, Message });
  expect(await lookup(found)).toBe(false);
  expect(await lookup({ ...found, StartTime: "2027-01-01T00:45:00" })).toBe(
    true,
  );
  expect(await lookup(failed("PerformanceGiorno == null - x"))).toBe(true);
  await expect(lookup(failed("Cinemas = null - x"))).rejects.toThrow();
  await expect(lookup({ ...found, PerformanceId: 1 })).rejects.toThrow();
  await expect(lookup(found, 503)).rejects.toThrow("HTTP 503");
});
