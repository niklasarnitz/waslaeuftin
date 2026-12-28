import { expect, spyOn, test } from "bun:test";

import type { ShowGroup } from "@waslaeuftin/cinema-providers/internal/providers/kinoheld/ShowGroup";
import { getKinoHeldBookingUrl } from "@waslaeuftin/cinema-providers/internal/providers/kinoheld/getKinoHeldBookingUrl";
import { getKinoHeldMovies } from "@waslaeuftin/cinema-providers/server";

const moviacKinoMetadata = {
  centerShorty: "moviac-kino-kaiserhof",
  centerId: "NDU2MzE4MA",
  createdAt: new Date(),
  updatedAt: new Date(),
  id: -2,
};

const validShowing = {
  id: "session-id",
  urlSlug: "show-slug",
  beginning: "2026-11-05T18:00:00Z",
  flags: [null, { name: "OV" }, { name: "OV" }],
  auditorium: { name: "Saal 1" },
  deeplink: null,
};

const validGroup = {
  movie: { title: "  Film  " },
  cinema: { urlSlug: "cinema", city: { urlSlug: "city" } },
  shows: { data: [validShowing] },
};

test("kinoheld retains actor credits, fallbacks and session languages without inferring sold out", async () => {
  await withKinoHeldPages(
    [
      {
        showGroups: {
          paginatorInfo: { hasMorePages: false },
          data: [
            {
              ...validGroup,
              movie: {
                ...validGroup.movie,
                actors: [
                  null,
                  { name: " Actor " },
                  { name: "Actor" },
                  { name: " " },
                ],
                description: "<p>A <b>story</b>.</p>",
                thumbnailImage: {
                  url: "https://images.example/poster.jpg",
                  isFallback: false,
                },
                genres: [{ name: "Drama" }],
                contentRating: { name: "12" },
                trailers: [{ format: "YOUTUBE", remoteVideoId: "aHw4PuLCUIc" }],
              },
              shows: {
                data: [
                  {
                    ...validShowing,
                    audioLanguage: { name: "English" },
                    subtitleLanguage: { name: "German" },
                    isBookable: false,
                    isReservable: true,
                  },
                ],
              },
            },
          ],
        },
      },
    ],
    async () => {
      const catalog = await getKinoHeldMovies(42, moviacKinoMetadata);
      expect(catalog.movies[0]?.evidence).toMatchObject({
        cast: ["Actor"],
        youtubeTrailerIds: ["aHw4PuLCUIc"],
      });
      expect(catalog.movies[0]?.sourceMetadata.fallback).toEqual({
        overview: "A story.",
        posterUrl: "https://images.example/poster.jpg",
        trailerUrl: "https://www.youtube.com/watch?v=aHw4PuLCUIc",
        genres: "Drama",
        certification: "FSK 12",
      });
      expect(catalog.showings[0]?.sourceMetadata.booking).toEqual({
        bookable: false,
        reservable: true,
      });
      expect(catalog.showings[0]?.showingAdditionalData).toEqual([
        "OV",
        "Sprache: English",
        "Untertitel: German",
        "Saal 1",
        "Online nicht buchbar",
        "Reservierbar",
      ]);
    },
  );
});

async function withKinoHeldPages(pages: unknown[], check: () => Promise<void>) {
  const respond = (
    _: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    if (typeof init?.body !== "string")
      throw new Error("Expected a JSON request body");
    const { query, variables } = JSON.parse(init.body) as {
      query: string;
      variables: { page: number };
    };
    return Promise.resolve(
      Response.json({
        data: query.includes("FetchCinemaAuditoriumCount")
          ? {
              cinema: {
                auditoriums: { data: [{ id: "one" }, { id: "two" }] },
              },
            }
          : pages[variables.page - 1],
      }),
    );
  };
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(respond, { preconnect: fetch.preconnect }),
  );
  try {
    await check();
  } finally {
    request.mockRestore();
  }
}

const invalidGroups = [
  ["null group", null],
  ["null movie", { ...validGroup, movie: null }],
  ["missing title", { ...validGroup, movie: {} }],
  ["blank title", { ...validGroup, movie: { title: " \t " } }],
  ["non-string title", { ...validGroup, movie: { title: 123 } }],
  ["null shows", { ...validGroup, shows: null }],
  ["missing shows data", { ...validGroup, shows: {} }],
  ["non-array shows", { ...validGroup, shows: { data: {} } }],
  ["null session", { ...validGroup, shows: { data: [null] } }],
  ...[undefined, null, "", "  ", 0, "invalid", "2026-02-30T18:00:00Z"].map(
    (beginning) => [
      `invalid beginning ${String(beginning)}`,
      {
        ...validGroup,
        shows: { data: [{ ...validShowing, beginning }] },
      },
    ],
  ),
  ...[undefined, null, "", "  ", 123].map((urlSlug) => [
    `invalid show slug ${String(urlSlug)}`,
    {
      ...validGroup,
      shows: { data: [{ ...validShowing, urlSlug }] },
    },
  ]),
  ...[
    null,
    {},
    { urlSlug: "", city: { urlSlug: "city" } },
    { urlSlug: "cinema", city: null },
    { urlSlug: "cinema", city: { urlSlug: " " } },
  ].map((cinema) => ["invalid cinema slugs", { ...validGroup, cinema }]),
];

for (const [name, group] of invalidGroups) {
  test(`kinoheld rejects incomplete programmes: ${JSON.stringify(name)}`, async () => {
    await withKinoHeldPages(
      [
        {
          showGroups: {
            paginatorInfo: { hasMorePages: false },
            data: [validGroup, group],
          },
        },
      ],
      async () => {
        // No catalog may escape to persistence, even alongside a valid session.
        const result: unknown = await getKinoHeldMovies(
          42,
          moviacKinoMetadata,
        ).catch((error: unknown) => error);
        expect(result).toBeInstanceOf(Error);
        expect(result instanceof Error ? result.message : "").toContain(
          "Incomplete KinoHeld",
        );
      },
    );
  });
}

for (const page of [
  null,
  {},
  { showGroups: null },
  { showGroups: { data: null, paginatorInfo: { hasMorePages: false } } },
  { showGroups: { data: [] } },
  { showGroups: { data: [], paginatorInfo: {} } },
  { showGroups: { data: [], paginatorInfo: { hasMorePages: null } } },
  { showGroups: { data: [], paginatorInfo: { hasMorePages: "false" } } },
]) {
  test(`kinoheld rejects incomplete final pages: ${JSON.stringify(page)}`, async () => {
    await withKinoHeldPages(
      [
        {
          showGroups: {
            paginatorInfo: { hasMorePages: true },
            data: [validGroup],
          },
        },
        page,
      ],
      async () => {
        const result: unknown = await getKinoHeldMovies(
          42,
          moviacKinoMetadata,
        ).catch((error: unknown) => error);
        expect(result).toBeInstanceOf(Error);
      },
    );
  });
}

test("kinoheld preserves valid paginated sessions and optional-field fallbacks", async () => {
  const beginnings = [
    "2026-11-05T18:00:00Z",
    "2026-11-05T19:00:00+01:00",
    "2026-11-05 18:00:00",
  ];
  await withKinoHeldPages(
    beginnings.map((beginning, index) => ({
      showGroups: {
        paginatorInfo: { hasMorePages: index < beginnings.length - 1 },
        data: [
          {
            ...validGroup,
            shows: {
              data: [
                index === 0
                  ? { ...validShowing, beginning }
                  : { urlSlug: "fallback", beginning },
              ],
            },
          },
        ],
      },
    })),
    async () => {
      const catalog = await getKinoHeldMovies(42, moviacKinoMetadata);
      expect(catalog.movies.map((movie) => movie.name)).toEqual([
        "  Film  ",
        "  Film  ",
        "  Film  ",
      ]);
      expect(catalog.showings).toHaveLength(3);
      expect(catalog.showings[0]).toMatchObject({
        movieName: "  Film  ",
        providerSessionId: "session-id",
        dateTime: new Date("2026-11-05T18:00:00Z"),
        showingAdditionalData: ["OV", "Saal 1"],
      });
      expect(catalog.showings[1]).toMatchObject({
        providerSessionId: "fallback",
        dateTime: new Date("2026-11-05T18:00:00Z"),
        showingAdditionalData: [],
      });
      expect(
        catalog.showings.every((show) =>
          Number.isFinite(show.dateTime.getTime()),
        ),
      ).toBe(true);
      expect(catalog.completeCinemaPrograms).toHaveLength(1);
      expect(catalog.completeCinemaPrograms[0]).toMatchObject({ cinemaId: 42 });
    },
  );
});

test("kinoheld empty programmes do not authorize withdrawals", async () => {
  for (const data of [[], [{ ...validGroup, shows: { data: [] } }]]) {
    await withKinoHeldPages(
      [{ showGroups: { data, paginatorInfo: { hasMorePages: false } } }],
      async () => {
        const catalog = await getKinoHeldMovies(42, moviacKinoMetadata);
        expect(catalog.showings).toEqual([]);
        expect(catalog.completeCinemaPrograms).toEqual([]);
      },
    );
  }
});

test("identity evidence: kinoheld retains production metadata and same-title film IDs", async () => {
  const queries: string[] = [];
  const respond = (
    _: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    if (typeof init?.body !== "string")
      throw new Error("Expected a JSON request body");
    const { query } = JSON.parse(init.body) as { query: string };
    queries.push(query);
    return Promise.resolve(
      Response.json({
        data: query.includes("FetchCinemaAuditoriumCount")
          ? { cinema: { auditoriums: { data: [{ id: "one" }] } } }
          : {
              showGroups: {
                paginatorInfo: { hasMorePages: false },
                data: ["96025", "other-film"].map((id) => ({
                  movie: {
                    id,
                    title: "Film",
                    titleOriginal: "Original Film",
                    productionYear: "1993",
                    duration: 125,
                    directors: [{ name: " Jonathan Demme " }, { name: "" }],
                    trailers:
                      id === "96025"
                        ? [
                            { format: "YOUTUBE", remoteVideoId: "aHw4PuLCUIc" },
                            { format: "YOUTUBE", remoteVideoId: "aHw4PuLCUIc" },
                            { format: "VIMEO", remoteVideoId: "Abcdefghijk" },
                            { format: "YOUTUBE", remoteVideoId: "Abc_123-XyZ" },
                          ]
                        : [{ format: "YOUTUBE", remoteVideoId: "Zyxwvutsrq0" }],
                    released: "2026-11-05",
                  },
                  cinema: {
                    urlSlug: "test-cinema",
                    city: { urlSlug: "test-city" },
                  },
                  shows: {
                    data: [
                      {
                        urlSlug: `show-${id}`,
                        beginning: "2026-11-05T18:00:00Z",
                        isBookable: id === "96025",
                        isReservable: true,
                        flags: [],
                        auditorium: null,
                        deeplink: null,
                      },
                    ],
                  },
                })),
              },
            },
      }),
    );
  };
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(respond, { preconnect: fetch.preconnect }),
  );
  try {
    const catalog = await getKinoHeldMovies(42, {
      ...moviacKinoMetadata,
      centerId: "identity-test",
    });
    expect(catalog.movies).toMatchObject([
      {
        provider: "KinoHeld",
        providerFilmId: "96025",
        evidence: {
          originalTitle: "Original Film",
          productionYear: 1993,
          runtimeMinutes: 125,
          director: "Jonathan Demme",
          youtubeTrailerIds: ["aHw4PuLCUIc", "Abc_123-XyZ"],
        },
      },
      {
        provider: "KinoHeld",
        providerFilmId: "other-film",
        evidence: {
          productionYear: 1993,
          youtubeTrailerIds: ["Zyxwvutsrq0"],
        },
      },
    ]);
    expect(catalog.showings).toMatchObject([
      {
        provider: "KinoHeld",
        providerFilmId: "96025",
        evidence: {
          originalTitle: "Original Film",
          productionYear: 1993,
          runtimeMinutes: 125,
          director: "Jonathan Demme",
          youtubeTrailerIds: ["aHw4PuLCUIc", "Abc_123-XyZ"],
        },
      },
      {
        provider: "KinoHeld",
        providerFilmId: "other-film",
        evidence: {
          productionYear: 1993,
          youtubeTrailerIds: ["Zyxwvutsrq0"],
        },
      },
    ]);
    const query = queries.find((value) =>
      value.includes("FetchShowGroupsForCinema"),
    );
    expect(query).toContain("titleOriginal");
    expect(query).toContain("isBookable");
    expect(query).toContain("isReservable");
    expect(catalog.showings.map((slot) => slot.showingAdditionalData)).toEqual([
      ["Online buchbar", "Reservierbar"],
      ["Online nicht buchbar", "Reservierbar"],
    ]);
    expect(query).toContain("productionYear");
    expect(query).toContain("duration");
    expect(query).toContain("directors");
    expect(query).toContain("actors");
    expect(query).toContain("audioLanguage");
    expect(query).toContain("subtitleLanguage");
    expect(query).toContain("isBookable");
    expect(query).toContain("thumbnailImage");
    expect(query).toMatch(
      /trailers\s*\{\s*format\s+remoteVideoId\s+(?:__typename\s*)?\}/,
    );
  } finally {
    request.mockRestore();
  }
});

test("identity evidence: kinoheld ignores invalid fields independently and accepts partial movies", async () => {
  const metadata = [
    {},
    {
      productionYear: "2026-11-05",
      duration: 0,
      titleOriginal: " ",
      directors: [null, { name: 123 }],
      trailers: null,
    },
    { productionYear: "1700", duration: -1, trailers: [] },
    { productionYear: "2101", duration: 12.5, trailers: "aHw4PuLCUIc" },
    {
      productionYear: "1993/2026",
      duration: "125",
      trailers: [
        null,
        {},
        { format: "YOUTUBE" },
        { format: "YOUTUBE", remoteVideoId: null },
        { format: "YOUTUBE", remoteVideoId: 12345678901 },
        { remoteVideoId: "aHw4PuLCUIc" },
      ],
    },
    {
      productionYear: 1993,
      duration: 1e20,
      trailers: [
        { format: "YOUTUBE", remoteVideoId: "" },
        { format: "YOUTUBE", remoteVideoId: "aHw4PuLCUI" },
        { format: "YOUTUBE", remoteVideoId: "aHw4PuLCUIcc" },
        { format: "YOUTUBE", remoteVideoId: "aHw4PuLCUI!" },
        { format: "YOUTUBE", remoteVideoId: "aHw4PuLCUIc\n" },
        { format: "YOUTUBE", remoteVideoId: " aHw4PuLCUIc " },
        { format: "YOUTUBE", remoteVideoId: "https://youtu.be/aHw4PuLCUIc" },
      ],
    },
    {
      productionYear: "invalid",
      duration: 125,
      trailers: [
        { format: "VIMEO", remoteVideoId: "aHw4PuLCUIc" },
        { format: "youtube", remoteVideoId: "aHw4PuLCUIc" },
      ],
    },
  ];
  const respond = (
    _: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    if (typeof init?.body !== "string")
      throw new Error("Expected a JSON request body");
    const { query } = JSON.parse(init.body) as { query: string };
    return Promise.resolve(
      Response.json({
        data: query.includes("FetchCinemaAuditoriumCount")
          ? { cinema: { auditoriums: { data: [] } } }
          : {
              showGroups: {
                paginatorInfo: { hasMorePages: false },
                data: metadata.map((fields) => ({
                  movie: { title: "Film", released: "2026-11-05", ...fields },
                  cinema: {
                    urlSlug: "test-cinema",
                    city: { urlSlug: "test-city" },
                  },
                  shows: {
                    data: [
                      {
                        urlSlug: "show",
                        beginning: "2026-11-05T18:00:00Z",
                        flags: [],
                        auditorium: null,
                        deeplink: null,
                      },
                    ],
                  },
                })),
              },
            },
      }),
    );
  };
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(respond, { preconnect: fetch.preconnect }),
  );
  try {
    const catalog = await getKinoHeldMovies(42, {
      ...moviacKinoMetadata,
      centerId: "partial-test",
    });
    const expected = [
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { runtimeMinutes: 125 },
    ];
    expect(catalog.movies.map((movie) => movie.evidence)).toEqual(expected);
    expect(catalog.showings.map((showing) => showing.evidence)).toEqual(
      expected,
    );
  } finally {
    request.mockRestore();
  }
});

const expectKinoHeldBookingUrls = (
  showings: Awaited<ReturnType<typeof getKinoHeldMovies>>["showings"],
  expected: { citySlug: string; cinemaSlug: string },
) => {
  if (showings.length === 0) {
    return;
  }

  for (const showing of showings) {
    expect(showing.bookingUrl).toBeTruthy();
    expect(showing.bookingUrl).not.toContain("undefined");
    expect(showing.bookingUrl).not.toContain("null");

    const url = new URL(showing.bookingUrl);
    const showSlug = url.pathname.split("/").at(-1);

    expect(url.protocol).toBe("https:");
    expect(url.hostname).toBe("www.kinoheld.de");
    expect(
      url.pathname.startsWith(
        `/kino/${expected.citySlug}/${expected.cinemaSlug}/show/`,
      ),
    ).toBe(true);
    expect(url.searchParams.get("mode")).toBe("widget");
    expect(url.searchParams.get("showId")).toBe(showSlug);
    expect(url.searchParams.get("rb")).toBe("0");
    expect(url.searchParams.get("change")).toBe("0");
  }
};

test("kinoheld: builds widget booking URLs", () => {
  const movie = {
    cinema: {
      urlSlug: "moviac-kino-kaiserhof",
      city: {
        urlSlug: "baden-baden",
      },
    },
  } as ShowGroup;
  const showing = {
    urlSlug: "12708",
  } as ShowGroup["shows"]["data"][number];

  expect(getKinoHeldBookingUrl(movie, showing)).toBe(
    "https://www.kinoheld.de/kino/baden-baden/moviac-kino-kaiserhof/show/12708?mode=widget&showId=12708&rb=0&change=0",
  );
});

test.skipIf(process.env.RUN_LIVE_PROVIDER_TESTS !== "1")(
  "kinoheld: Traumpalast Leonberg",
  async () => {
    const { movies, showings } = await getKinoHeldMovies(-1, {
      centerShorty: "traumpalast-leonberg",
      centerId: "MjI2MDM4MA",
      createdAt: new Date(),
      updatedAt: new Date(),
      id: -2,
    });

    console.info(
      `Got ${movies.length} movies with ${showings.length} showings for Traumpalast Leonberg`,
    );

    expect(movies.length).toBeGreaterThan(0);
    expect(showings.length).toBeGreaterThan(0);
  },
  { timeout: 20000 },
);

test.skipIf(process.env.RUN_LIVE_PROVIDER_TESTS !== "1")(
  "kinoheld: moviac - Kino im Kaiserhof booking URLs",
  async () => {
    const { showings } = await getKinoHeldMovies(-1, moviacKinoMetadata);

    expectKinoHeldBookingUrls(showings, {
      citySlug: "baden-baden",
      cinemaSlug: "moviac-kino-kaiserhof",
    });
  },
  { timeout: 20000 },
);

test.skipIf(process.env.RUN_LIVE_PROVIDER_TESTS !== "1")(
  "kinoheld: IMAX Traumpalast Leonberg",
  async () => {
    const { movies, showings } = await getKinoHeldMovies(-1, {
      centerShorty: "traumpalast-imax-leonberg",
      centerId: "Mzg0MDgyOA",
      createdAt: new Date(),
      updatedAt: new Date(),
      id: -2,
    });

    console.info(
      `Got ${movies.length} movies with ${showings.length} showings for IMAX Traumpalast Leonberg`,
    );

    expect(movies.length).toBeGreaterThan(0);
    expect(showings.length).toBeGreaterThan(0);
  },
  { timeout: 20000 },
);
