/* eslint-disable @typescript-eslint/no-non-null-assertion -- Fixtures have known shapes. */
/* eslint-disable @typescript-eslint/require-await -- Async HTTP test doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers must be awaited. */
import { expect, test } from "bun:test";
import moment from "moment-timezone";

import type { RawResponse } from "@waslaeuftin/cinema-providers/internal/fetchText";
import { createWebediaClient } from "@waslaeuftin/cinema-providers/internal/providers/webedia/getWebediaMovies";

const UUID = "7a1ca283-70ac-5eee-976d-949d925d0bb1";
const OTHER_UUID = "abd2b022-f620-532e-9045-2c78e313b6a7";
type Provider = "Everyman" | "Showcase" | "VueDK";
const ticketHost = (provider: Provider) =>
  provider === "VueDK"
    ? "bestilling.biografenvue.dk"
    : provider === "Everyman"
      ? "purchase.everymancinema.com"
      : "tickets.showcasecinemas.co.uk";
// Reduced fixtures retain the actual guest-response nesting and units.
const session = (
  startsAt = "2026-12-28T01:15:00",
  uuid = UUID,
  provider: Provider = "Everyman",
) => ({
  id: `269068-${startsAt.replace("T", " ")}-Format.Projection.Digital`,
  startsAt,
  tags: ["Showtime.Accessibility.ClosedCaption", "Format.Projection.Digital"],
  isExpired: false,
  data: {
    ticketing: [
      {
        urls: [`https://${ticketHost(provider)}/launch/ticketing/${uuid}`],
        type: "DESKTOP",
        provider: "default",
      },
    ],
  },
  occupancy: { rate: 100 },
  screen: { name: "Screen 1" },
  nextShowtimes: [],
});
const film = () => ({
  id: "269068",
  title: "  Avengers: Doomsday  ",
  originalTitle: "Avengers: Doomsday",
  runtime: 9060,
  genres: "Adventure, Action",
  synopsis: "<p>Heroes &amp; worlds</p>",
  poster: "https://cms-assets.webediamovies.pro/poster.jpg",
  certificate: "12A",
  casting: ["Robert Downey Jr.", "Chris Evans", "Chris Hemsworth"],
  direction: ["Joe Russo", "Anthony Russo"],
  release: "2026-12-16T00:00:00.000Z",
  trailer: { HD: "https://m.boxoffice.media/trailer.mov", SD: null },
});
type Session = ReturnType<typeof session>;
interface Envelope {
  schedule: Record<string, Record<string, Session[]>>;
  moviesTags: Record<string, string[]>;
  showtimesDates: string[];
}
const response = (data: unknown): RawResponse => ({
  status: 200,
  body: JSON.stringify(data),
});

const fixture = (
  options: {
    provider?: Provider;
    venue?: string;
    today?: string;
    now?: string;
    sessions?: { filmId: string; session: Session }[];
    films?: unknown;
    transform?: (envelope: Envelope, url: URL) => unknown;
    transport?: (url: URL) => RawResponse | undefined;
  } = {},
) => {
  const provider = options.provider ?? "Everyman";
  const venue =
    options.venue ??
    (provider === "VueDK"
      ? "G029U"
      : provider === "Everyman"
        ? "G004G"
        : "X06JH");
  const today = options.today ?? "2026-12-28";
  const last = moment.utc(today).add(7, "days").format("YYYY-MM-DD");
  const sessions = options.sessions ?? [
    { filmId: "269068", session: session(`${today}T01:15:00`, UUID, provider) },
    {
      filmId: "269068",
      session: session(`${last}T20:00:00`, OTHER_UUID, provider),
    },
  ];
  const requests: URL[] = [];
  const client = createWebediaClient(
    async (input, headers) => {
      const url = new URL(input);
      requests.push(url);
      expect(headers.Accept).toBe("application/json");
      const override = options.transport?.(url);
      if (override) return override;
      if (url.pathname.endsWith("/movies")) {
        expect(url.searchParams.get("basic")).toBe("false");
        expect(url.searchParams.get("castingLimit")).toBe("3");
        return response(options.films ?? [film()]);
      }
      expect(JSON.parse(url.searchParams.get("theaters")!)).toEqual({
        id: venue,
        timeZone: provider === "VueDK" ? "Europe/Copenhagen" : "Europe/London",
      });
      expect(url.searchParams.get("nin")).toBe(
        provider === "VueDK" ? "Showtime.Service.VIP" : null,
      );
      const from = url.searchParams.get("from")!;
      const to = url.searchParams.get("to")!;
      const envelope: Envelope = {
        schedule: {},
        moviesTags: {},
        showtimesDates: [],
      };
      for (const entry of sessions) {
        const local = entry.session.startsAt;
        if (
          local < from ||
          local > to ||
          (provider !== "VueDK" && local === to)
        )
          continue;
        const businessDay = moment
          .utc(local.slice(0, 10))
          .subtract(local.slice(11) < "03:00:00" ? 1 : 0, "day")
          .format("YYYY-MM-DD");
        const days = (envelope.schedule[entry.filmId] ??= {});
        (days[businessDay] ??= []).push(entry.session);
        envelope.moviesTags[entry.filmId] = ["Showtime.Restriction.BabyClub"];
        if (!envelope.showtimesDates.includes(businessDay))
          envelope.showtimesDates.push(businessDay);
      }
      return response({
        [venue]: options.transform?.(envelope, url) ?? envelope,
      });
    },
    () => new Date(options.now ?? `${today}T12:00:00Z`),
  );
  return {
    requests,
    get: () => client.getMovies(42, provider, venue),
  };
};

for (const venue of ["G029U", "G029T", "X0TBB"]) {
  test(`VueDK ${venue}: Danish hosts, VIP exclusion and Copenhagen calendar coverage`, async () => {
    const f = fixture({ provider: "VueDK", venue });
    const catalog = await f.get();
    expect(f.requests.every((url) => url.host === "www.biografenvue.dk")).toBe(
      true,
    );
    expect(catalog.provider).toBe("VueDK");
    expect(catalog.cinemaSourceKeys).toEqual({ 42: venue });
    expect(catalog.completeCinemaPrograms).toEqual([
      {
        cinemaId: 42,
        from: new Date("2026-12-27T23:00:00Z"),
        to: new Date("2027-01-04T23:00:00Z"),
      },
    ]);
    expect(catalog.showings).toHaveLength(2);
    expect(catalog.showings[0]).toMatchObject({
      provider: "VueDK",
      providerSessionId: `${venue}:${UUID}`,
      dateTime: new Date("2026-12-28T00:15:00Z"),
      bookingUrl: `https://bestilling.biografenvue.dk/launch/ticketing/${UUID}`,
    });
  });
}

test.each(["VueDK", "Everyman"] as const)(
  "%s: missing optional screens retain sessions without inventing a screen",
  async (provider) => {
    const catalog = await fixture({
      provider,
      transform: (envelope) => {
        for (const days of Object.values(envelope.schedule))
          for (const entries of Object.values(days))
            for (const s of entries) Reflect.deleteProperty(s, "screen");
        return envelope;
      },
    }).get();
    expect(catalog.showings).toHaveLength(2);
    expect(catalog.showings[0]?.showingAdditionalData).toEqual([
      "Closed captions",
      "Digital",
    ]);
    expect(catalog.showings[0]?.sourceMetadata).not.toHaveProperty(
      "webedia.screen",
    );
  },
);

test("VueDK: inclusive API boundaries deduplicate but replacement stays half-open", async () => {
  const catalog = await fixture({
    provider: "VueDK",
    sessions: [
      session("2026-12-28T01:15:00", UUID, "VueDK"),
      session("2027-01-03T03:00:00", OTHER_UUID, "VueDK"),
      session(
        "2027-01-05T00:00:00",
        "00000000-0000-0000-0000-000000000003",
        "VueDK",
      ),
    ].map((s) => ({ filmId: "269068", session: s })),
  }).get();
  expect(catalog.showings.map((s) => s.dateTime.toISOString())).toEqual([
    "2026-12-28T00:15:00.000Z",
    "2027-01-03T02:00:00.000Z",
  ]);
});

test("VueDK: Copenhagen summer time, DST boundaries, and local rather than UTC today", async () => {
  for (const [today, from, to] of [
    ["2026-07-06", "2026-07-05T22:00:00Z", "2026-07-13T22:00:00Z"],
    ["2026-03-28", "2026-03-27T23:00:00Z", "2026-04-04T22:00:00Z"],
    ["2026-10-24", "2026-10-23T22:00:00Z", "2026-10-31T23:00:00Z"],
  ]) {
    const catalog = await fixture({ provider: "VueDK", today }).get();
    expect(catalog.completeCinemaPrograms).toEqual([
      { cinemaId: 42, from: new Date(from!), to: new Date(to!) },
    ]);
  }
  const catalog = await fixture({
    provider: "VueDK",
    now: "2026-12-27T23:30:00Z",
  }).get();
  expect(catalog.completeCinemaPrograms?.[0]?.from.toISOString()).toBe(
    "2026-12-27T23:00:00.000Z",
  );
});

test("VueDK: rejects Copenhagen gaps, folds, malformed local times and UK ticket hosts", async () => {
  for (const [today, local] of [
    ["2026-03-28", "2026-03-29T02:30:00"],
    ["2026-10-24", "2026-10-25T02:30:00"],
    ["2026-12-28", "2026-12-28T09:00:00Z"],
    ["2026-12-28", "2026-12-28T25:00:00"],
  ]) {
    await expect(
      fixture({
        provider: "VueDK",
        today,
        sessions: [
          { filmId: "269068", session: session(local, UUID, "VueDK") },
        ],
      }).get(),
    ).rejects.toThrow("Copenhagen showtime");
  }
  await expect(
    fixture({
      provider: "VueDK",
      sessions: [
        { filmId: "269068", session: session() },
        {
          filmId: "269068",
          session: session("2027-01-04T20:00:00", OTHER_UUID, "VueDK"),
        },
      ],
    }).get(),
  ).rejects.toThrow("unapproved ticket URL");
});

for (const provider of ["Everyman", "Showcase"] as const) {
  test(`${provider}: joins public schedule and films with bounded calendar coverage`, async () => {
    const f = fixture({ provider });
    const catalog = await f.get();
    const venue = provider === "Everyman" ? "G004G" : "X06JH";
    expect(catalog.provider).toBe(provider);
    expect(catalog.fetchedCinemaIds).toEqual([42]);
    expect(catalog.cinemaSourceKeys).toEqual({ 42: venue });
    expect(catalog.completeCinemaPrograms).toEqual([
      {
        cinemaId: 42,
        from: new Date("2026-12-28T00:00:00Z"),
        to: new Date("2027-01-05T00:00:00Z"),
      },
    ]);
    expect(f.requests.map((url) => url.searchParams.get("from"))).toEqual([
      "2026-12-27T03:00:00",
      "2027-01-03T03:00:00",
      null,
    ]);
    expect(f.requests.map((url) => url.searchParams.get("to"))).toEqual([
      "2027-01-03T03:00:00",
      "2027-01-05T03:00:00",
      null,
    ]);
    expect(catalog.movies).toHaveLength(1);
    expect(catalog.showings).toHaveLength(2);
    expect(catalog.movies[0]?.name).toBe("  Avengers: Doomsday  ");
    expect(catalog.showings[0]).toMatchObject({
      movieName: "  Avengers: Doomsday  ",
      providerFilmId: "269068",
      providerSessionId: `${venue}:${UUID}`,
      bookingUrl: `https://${ticketHost(provider)}/launch/ticketing/${UUID}`,
      dateTime: new Date("2026-12-28T01:15:00Z"),
      showingAdditionalData: ["Screen 1", "Closed captions", "Digital"],
    });
    // Aggregate movie tags and occupancy never become per-session claims.
    expect(catalog.showings[0]?.showingAdditionalData).not.toContain(
      "Showtime.Restriction.BabyClub",
    );
    expect(catalog.showings[0]?.sourceMetadata).not.toHaveProperty("booking");
    expect(catalog.movies[0]?.evidence).toEqual({
      originalTitle: "Avengers: Doomsday",
      director: "Joe Russo, Anthony Russo",
      cast: ["Robert Downey Jr.", "Chris Evans", "Chris Hemsworth"],
      runtimeMinutes: 151,
      catalogReleaseDate: "2026-12-16",
    });
    expect(catalog.showings[0]?.evidence).toEqual(catalog.movies[0]?.evidence);
    expect(catalog.movies[0]?.sourceMetadata).toEqual({
      fallback: {
        overview: "Heroes & worlds",
        posterUrl: "https://cms-assets.webediamovies.pro/poster.jpg",
        genres: "Adventure, Action",
        certification: "12A",
        trailerUrl: "https://m.boxoffice.media/trailer.mov",
      },
    });
  });
}

test("includes preceding business interval but clips results at calendar boundaries", async () => {
  const entries = [
    session("2026-12-27T23:30:00", "00000000-0000-0000-0000-000000000001"),
    session(),
    session("2027-01-04T20:00:00", OTHER_UUID),
    session("2027-01-05T01:00:00", "00000000-0000-0000-0000-000000000002"),
  ];
  const catalog = await fixture({
    sessions: entries.map((s) => ({ filmId: "269068", session: s })),
  }).get();
  expect(catalog.showings.map((s) => s.dateTime.toISOString())).toEqual([
    "2026-12-28T01:15:00.000Z",
    "2027-01-04T20:00:00.000Z",
  ]);
});

test("uses London summer time and calendar arithmetic across both DST transitions", async () => {
  for (const [today, from, to] of [
    ["2026-07-06", "2026-07-05T23:00:00Z", "2026-07-13T23:00:00Z"],
    ["2026-03-28", "2026-03-28T00:00:00Z", "2026-04-04T23:00:00Z"],
    ["2026-10-24", "2026-10-23T23:00:00Z", "2026-11-01T00:00:00Z"],
  ]) {
    const catalog = await fixture({ today }).get();
    expect(catalog.completeCinemaPrograms).toEqual([
      { cinemaId: 42, from: new Date(from!), to: new Date(to!) },
    ]);
  }
});

test("accepts calendar-day labels for after-midnight sessions without losing the preceding interval", async () => {
  const catalog = await fixture({
    transform: (envelope) => {
      const days = envelope.schedule["269068"]!;
      if (days["2026-12-27"]) {
        days["2026-12-28"] = days["2026-12-27"];
        delete days["2026-12-27"];
        envelope.showtimesDates = ["2026-12-28"];
      }
      return envelope;
    },
  }).get();
  expect(catalog.showings[0]?.dateTime.toISOString()).toBe(
    "2026-12-28T01:15:00.000Z",
  );
});

test("delegates strict invalid, ambiguous, and gap times to parseLondonTime", async () => {
  for (const [today, local] of [
    ["2026-03-28", "2026-03-29T01:30:00"],
    ["2026-10-24", "2026-10-25T01:30:00"],
    ["2026-12-28", "2026-12-28T09:00:00Z"],
    ["2026-12-28", "2026-12-28T25:00:00"],
  ]) {
    await expect(
      fixture({
        today,
        sessions: [{ filmId: "269068", session: session(local) }],
      }).get(),
    ).rejects.toThrow();
  }
});

test("exact duplicate sessions and films dedupe, same-time different screens survive", async () => {
  const first = session();
  const second = session(first.startsAt, OTHER_UUID);
  second.screen.name = "Screen 2";
  const last = session(
    "2027-01-04T20:00:00",
    "00000000-0000-0000-0000-000000000003",
  );
  const catalog = await fixture({
    sessions: [first, structuredClone(first), second, last].map((s) => ({
      filmId: "269068",
      session: s,
    })),
    films: [film(), film()],
  }).get();
  expect(catalog.movies).toHaveLength(1);
  expect(catalog.showings).toHaveLength(3);
  expect(new Set(catalog.showings.map((s) => s.providerSessionId)).size).toBe(
    3,
  );
});

test("session identity is independent of mutable schedule tags", async () => {
  const original = await fixture().get();
  const changed = await fixture({
    transform: (envelope) => {
      for (const days of Object.values(envelope.schedule)) {
        for (const entries of Object.values(days)) {
          for (const s of entries) {
            s.id += ",Internal.Data.AlmostSoldOut";
            s.tags.push("Internal.Data.AlmostSoldOut");
          }
        }
      }
      return envelope;
    },
  }).get();
  expect(changed.showings.map((s) => s.providerSessionId)).toEqual(
    original.showings.map((s) => s.providerSessionId),
  );
  expect(changed.showings[0]?.showingAdditionalData).toEqual(
    original.showings[0]?.showingAdditionalData,
  );
});

test("rejects conflicting schedule ids, ticket UUIDs, and film ids", async () => {
  for (const mutate of [
    (s: Session) => {
      s.startsAt = "2026-12-28T02:00:00";
    },
    (s: Session) => {
      s.screen.name = "Screen 2";
    },
    (s: Session) => {
      s.tags.push("Format.Projection.3D");
    },
    (s: Session) => {
      s.data.ticketing[0]!.urls = [
        `https://purchase.everymancinema.com/launch/ticketing/${OTHER_UUID}`,
      ];
    },
  ]) {
    const changed = session();
    mutate(changed);
    await expect(
      fixture({
        sessions: [
          session(),
          changed,
          session(
            "2027-01-04T20:00:00",
            "00000000-0000-0000-0000-000000000003",
          ),
        ].map((s) => ({ filmId: "269068", session: s })),
      }).get(),
    ).rejects.toThrow("conflicting");
  }
  await expect(
    fixture({ films: [film(), { ...film(), title: "Other" }] }).get(),
  ).rejects.toThrow("conflicting film");
});

test("uses film ids rather than titles and sends repeated ids", async () => {
  const f = fixture({
    sessions: [
      { filmId: "269068", session: session() },
      { filmId: "274111", session: session("2027-01-04T20:00:00", OTHER_UUID) },
    ],
    films: [film(), { ...film(), id: "274111", originalTitle: "Other Film" }],
  });
  const catalog = await f.get();
  expect(catalog.movies).toHaveLength(2);
  expect(f.requests.at(-1)?.searchParams.getAll("ids")).toEqual([
    "269068",
    "274111",
  ]);
  expect(catalog.showings[1]?.evidence?.originalTitle).toBe("Other Film");
});

test("fetches all film batches and does not mistake the first batch for a complete join", async () => {
  const sessions = Array.from({ length: 41 }, (_, index) => ({
    filmId: String(269068 + index),
    session: session(
      `2026-12-28T10:${String(index).padStart(2, "0")}:00`,
      `00000000-0000-0000-0000-${String(index).padStart(12, "0")}`,
    ),
  }));
  sessions.push({
    filmId: "269068",
    session: session("2027-01-04T20:00:00", OTHER_UUID),
  });
  const f = fixture({
    sessions,
    transport: (url) =>
      url.pathname.endsWith("/movies")
        ? response(
            url.searchParams.getAll("ids").map((id) => ({ ...film(), id })),
          )
        : undefined,
  });
  const catalog = await f.get();
  expect(catalog.movies).toHaveLength(41);
  expect(catalog.showings).toHaveLength(42);
  expect(
    f.requests
      .filter((url) => url.pathname.endsWith("/movies"))
      .map((url) => url.searchParams.getAll("ids").length),
  ).toEqual([40, 1]);
});

test("rejects missing, unsolicited, malformed, and blank film joins", async () => {
  for (const films of [
    [],
    {},
    null,
    [null],
    [{ ...film(), id: "9" }],
    [{ ...film(), title: " \t " }],
    [{ ...film(), id: 269068 }],
  ]) {
    // Explicit null is tested through the transport because fixture nullish defaults are intentional.
    await expect(
      fixture({
        transport: (url) =>
          url.pathname.endsWith("/movies") ? response(films) : undefined,
      }).get(),
    ).rejects.toThrow();
  }
});

test("omits invalid optional identity and media instead of guessing runtime units", async () => {
  for (const runtime of [0, -60, 9061, 90.5, "9060", null]) {
    const catalog = await fixture({
      films: [
        {
          ...film(),
          runtime,
          originalTitle: " ",
          direction: [],
          casting: [],
          release: "2026-02-30T00:00:00.000Z",
          synopsis: " ",
          genres: [],
          poster: "http://invalid.test/image.jpg",
          certificate: null,
          trailer: null,
        },
      ],
    }).get();
    expect(catalog.movies[0]?.evidence).toBeUndefined();
    expect(catalog.showings[0]?.evidence).toBeUndefined();
    expect(catalog.movies[0]?.sourceMetadata).toBeUndefined();
  }
});

test.each(["Everyman", "Showcase"] as const)(
  "%s: a sold-out session keeps its identity and does not close other sessions",
  async (provider) => {
    const sold = session(undefined, UUID, provider);
    const url = `https://${ticketHost(provider)}/launch/ticketing/${UUID}?x-wwm-soldout=1`;
    sold.data.ticketing[0]!.urls = [url];
    const catalog = await fixture({
      provider,
      sessions: [
        { filmId: "269068", session: sold },
        {
          filmId: "269068",
          session: session("2027-01-04T20:00:00", OTHER_UUID, provider),
        },
      ],
    }).get();
    expect(catalog.showings).toHaveLength(2);
    expect(catalog.showings[0]).toMatchObject({
      providerSessionId: `${provider === "Everyman" ? "G004G" : "X06JH"}:${UUID}`,
      bookingUrl: url,
      sourceMetadata: { booking: { soldOut: true, bookable: false } },
    });
    expect(catalog.showings[1]?.sourceMetadata).not.toHaveProperty("booking");
  },
);

test("rejects malicious, mismatched-provider, missing and conflicting ticket URLs", async () => {
  for (const urls of [
    [],
    [
      `https://purchase.everymancinema.com/launch/ticketing/${UUID}?x-wwm-soldout=1&redirect=evil`,
    ],
    [
      `https://purchase.everymancinema.com/launch/ticketing/${UUID}?x-wwm-soldout=2`,
    ],
    ["https://purchase.everymancinema.com.evil.test/launch/ticketing/" + UUID],
    [`http://purchase.everymancinema.com/launch/ticketing/${UUID}`],
    [`https://u:p@purchase.everymancinema.com/launch/ticketing/${UUID}`],
    [`https://tickets.showcasecinemas.co.uk/launch/ticketing/${UUID}`],
    [`https://purchase.everymancinema.com:444/launch/ticketing/${UUID}`],
    [
      `https://purchase.everymancinema.com/launch/ticketing/${UUID}?redirect=evil`,
    ],
    ["https://purchase.everymancinema.com/"],
    ["not a url"],
    [UUID, OTHER_UUID].map(
      (id) => `https://purchase.everymancinema.com/launch/ticketing/${id}`,
    ),
  ]) {
    await expect(
      fixture({
        transform: (envelope) => {
          Object.values(envelope.schedule)[0]![
            Object.keys(Object.values(envelope.schedule)[0]!)[0]!
          ]![0]!.data.ticketing[0]!.urls = urls;
          return envelope;
        },
      }).get(),
    ).rejects.toThrow();
  }
});

test("fails closed on wrong venue, HTTP errors, malformed or partial schedules", async () => {
  for (const body of [
    "<html>Error</html>",
    "null",
    "[]",
    "{}",
    JSON.stringify({ WRONG: { schedule: {} } }),
    JSON.stringify({ G004G: { schedule: {} }, OTHER: {} }),
  ]) {
    await expect(
      fixture({ transport: () => ({ status: 200, body }) }).get(),
    ).rejects.toThrow();
  }
  await expect(
    fixture({ transport: () => ({ status: 503, body: "Unavailable" }) }).get(),
  ).rejects.toThrow("503");
  for (const transform of [
    (e: Envelope) => ({ ...e, schedule: [] }),
    (e: Envelope) => ({ ...e, moviesTags: {} }),
    (e: Envelope) => ({ ...e, showtimesDates: [] }),
    (e: Envelope) => ({
      ...e,
      showtimesDates: [...e.showtimesDates, "2026-12-30"],
    }),
    (e: Envelope) => ({ ...e, truncated: true }),
  ]) {
    await expect(fixture({ transform }).get()).rejects.toThrow();
  }
  await expect(fixture({ sessions: [] }).get()).rejects.toThrow("empty");
  // A successful first interval cannot authorize replacement if the next is empty or fails.
  await expect(
    fixture({ sessions: [{ filmId: "269068", session: session() }] }).get(),
  ).rejects.toThrow("empty");
  await expect(
    fixture({
      transport: (url) =>
        url.searchParams.get("from") === "2027-01-03T03:00:00"
          ? { status: 500, body: "Failed second interval" }
          : undefined,
    }).get(),
  ).rejects.toThrow("500");
});

test("rejects malformed session shape, unknown nested schedules and date mismatches", async () => {
  for (const invalid of [
    { id: " " },
    { startsAt: 123 },
    { tags: "3D" },
    { tags: [null] },
    { isExpired: null },
    { data: {} },
    { screen: null },
    { nextShowtimes: [{}] },
    { startsAt: "2026-12-28T04:00:00" },
  ]) {
    await expect(
      fixture({
        transform: (envelope) => {
          const first = Object.values(
            Object.values(envelope.schedule)[0]!,
          )[0]![0]!;
          Object.assign(first, invalid);
          return envelope;
        },
      }).get(),
    ).rejects.toThrow();
  }
});

test("never caches programme responses between refreshes", async () => {
  const f = fixture();
  await f.get();
  await f.get();
  expect(
    f.requests.filter((url) => url.pathname.endsWith("/schedule")),
  ).toHaveLength(4);
  expect(
    f.requests.filter((url) => url.pathname.endsWith("/movies")),
  ).toHaveLength(2);
});

test("retains explicit expiration without deriving sold-out or bookable claims from occupancy", async () => {
  const catalog = await fixture({
    transform: (envelope) => {
      for (const days of Object.values(envelope.schedule))
        for (const entries of Object.values(days))
          for (const s of entries) s.isExpired = true;
      return envelope;
    },
  }).get();
  expect(catalog.showings[0]?.sourceMetadata).toMatchObject({
    booking: { bookable: false },
  });
  expect(catalog.showings[0]?.sourceMetadata).not.toHaveProperty(
    "booking.soldOut",
  );
});
