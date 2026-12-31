import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import type { TmdbMovieSearchResult } from "@waslaeuftin/types/TmdbMovieSearchResult";
import { RateLimitedQueue } from "@waslaeuftin/helpers/RateLimitedQueue";
import { auditedSneakTitles } from "@waslaeuftin/tests/fixtures/auditedSneakTitles";

mock.module("@waslaeuftin/env", () => ({
  env: { TMDB_API_KEY: "test", TMDB_MIN_CONFIDENCE_SCORE: 0.68 },
}));
const { TmdbMovieMatcher } =
  await import("@waslaeuftin/helpers/tmdb/TmdbMovieMatcher");

const movie = (
  id: number,
  title: string,
  year: number,
  originalTitle = title,
  popularity = 1,
): TmdbMovieSearchResult => ({
  id,
  title,
  original_title: originalTitle,
  release_date: `${year}-01-01`,
  popularity,
  original_language: "de",
  overview: null,
  poster_path: "/poster.jpg",
  backdrop_path: null,
  vote_average: 0,
  vote_count: 0,
  adult: false,
  video: false,
  genre_ids: [],
});

let restoreFetch: (() => void) | undefined;
const mockTmdb = (respond: (url: URL) => Response) => {
  restoreFetch?.();
  const implementation = Object.assign(
    async (input: RequestInfo | URL) => respond(new URL(String(input))),
    { preconnect: globalThis.fetch.preconnect },
  );
  const spy = spyOn(globalThis, "fetch").mockImplementation(implementation);
  restoreFetch = () => spy.mockRestore();
};
const evaluate = async (title: string, candidates: TmdbMovieSearchResult[]) => {
  mockTmdb((url) =>
    Response.json(
      url.pathname.endsWith("/alternative_titles")
        ? { titles: [] }
        : { results: candidates },
    ),
  );
  return new TmdbMovieMatcher().evaluate(title);
};

let restoreQueue: (() => void) | undefined;
beforeEach(() => {
  // HTTP here is entirely fixture-backed. Bypass only this test's queue waits;
  // exercise real throttling separately without changing production defaults.
  const spy = spyOn(RateLimitedQueue.prototype, "run").mockImplementation(
    async <T>(fn: () => Promise<T>): Promise<T> => fn(),
  );
  restoreQueue = () => spy.mockRestore();
});
afterEach(() => {
  restoreFetch?.();
  restoreQueue?.();
});

describe("TmdbMovieMatcher audited cinema titles", () => {
  test("a deleted search hit cannot block a programme or win a match", async () => {
    const results = [
      movie(1, "Wonka", 2023),
      movie(2, "Willy Wonka - Saga", 2026),
    ];
    mockTmdb((url) => {
      if (url.pathname.startsWith("/3/movie/2"))
        return new Response(null, { status: 404 });
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json({ results });
    });
    const result = await new TmdbMovieMatcher().evaluate(
      "Musical Mittwoch: Wonka",
    );
    expect(result.candidates?.map((c) => c.tmdbMovieId)).toEqual([1]);
  });

  test("missing aliases alone do not disqualify an existing film", async () => {
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return new Response(null, { status: 404 });
      if (url.pathname.endsWith("/movie/1"))
        return Response.json(movie(1, "Wonka", 2023));
      return Response.json({ results: [movie(1, "Wonka", 2023)] });
    });
    await expect(
      new TmdbMovieMatcher().evaluate("Musical Mittwoch: Wonka"),
    ).rejects.toThrow("TMDB alternate titles failed (404)");
  });

  test("a lone localized prefix cannot establish the film", async () => {
    const film = movie(1, "Nurejew - The White Crow", 2018, "The White Crow");
    expect((await evaluate("Nurejew", [film])).acceptedCandidate).toBeNull();
    expect(
      (await evaluate("The White Crow", [film])).acceptedCandidate?.tmdbMovieId,
    ).toBe(1);
  });

  test.each([
    [
      "Lieblingsmenschen",
      "Lieblingsmenschen - Die außergewöhnliche Freundschaft von Agnes & Amir",
    ],
    ["Singing in the Rain", "Singin' in the Rain"],
  ])(
    "abstains when a second film plausibly shares %s",
    async (title, variant) => {
      const result = await evaluate(title, [
        movie(1, title, 2019),
        movie(2, variant, 1952),
      ]);
      expect(result.decisionReason).toBe("ambiguous");
      expect(result.acceptedCandidate).toBeNull();
    },
  );

  test("a documented translation can be missing from the German search page", async () => {
    const title = "Die fünfte Jahreszeit";
    const later = movie(1, title, 2012, "La cinquième saison");
    const earlier = movie(2, "Fasl-e panjom", 1997);
    const cast = ["Golab Adineh", "Ali Sarkhani", "Roya Nonahali"];
    mockTmdb((url) => {
      if (url.pathname.endsWith("/search/movie"))
        return Response.json({
          results:
            url.searchParams.get("query") === earlier.title
              ? [earlier]
              : [later],
        });
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json({
        ...earlier,
        runtime: 80,
        credits: {
          cast: [
            { name: "Golab Adine" },
            { name: "Ali Sarkhani" },
            { name: "Roya Nownahali" },
          ],
          crew: [{ job: "Director", name: "Rafi Pitts" }],
        },
      });
    });
    const matcher = new TmdbMovieMatcher();
    expect((await matcher.evaluate(title)).decisionReason).toBe("ambiguous");
    expect(
      (await matcher.evaluate(title, { productionYear: 2012 }))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(1);
    const evidence = { productionYear: 1997, director: "Rafi Pitts", cast };
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate?.tmdbMovieId,
    ).toBe(2);
    expect(
      (await matcher.evaluate(title, { ...evidence, cast: ["Ali Sarkhani"] }))
        .acceptedCandidate,
    ).toBeNull();
  });

  test("an official short title competes with an exact title, a subtitle alone does not", async () => {
    const title = "Adieu Berthe";
    const films = [
      movie(1, title, 1970),
      movie(
        2,
        `${title} - Omas Vermächtnis`,
        2012,
        `${title} ou l'enterrement de mémé`,
      ),
      movie(3, `Making of: ${title}`, 2013),
    ];
    for (const shared of [true, false]) {
      mockTmdb((url) =>
        Response.json(
          url.pathname.endsWith("/search/movie")
            ? { results: films }
            : {
                titles:
                  url.pathname.endsWith("/3/alternative_titles") ||
                  (shared && url.pathname.endsWith("/2/alternative_titles"))
                    ? [{ title }]
                    : [],
              },
        ),
      );
      const result = await new TmdbMovieMatcher().evaluate(title);
      expect(result.decisionReason).toBe(shared ? "ambiguous" : "matched");
      expect(result.acceptedCandidate?.tmdbMovieId).toBe(
        shared ? undefined : 1,
      );
    }
  });

  test("a localized subtitle needs a confirmed standalone alias to compete", async () => {
    const title = "The New West";
    const films = [
      movie(1, title, 2014),
      movie(2, `East of Wall - ${title}`, 2025, "East of Wall"),
    ];
    for (const shared of [true, false]) {
      mockTmdb((url) =>
        Response.json(
          url.pathname.endsWith("/search/movie")
            ? { results: films }
            : {
                titles:
                  shared && url.pathname.endsWith("/2/alternative_titles")
                    ? [{ title }]
                    : [],
              },
        ),
      );
      const result = await new TmdbMovieMatcher().evaluate(title);
      expect(result.decisionReason).toBe(shared ? "ambiguous" : "matched");
      expect(result.acceptedCandidate?.tmdbMovieId).toBe(
        shared ? undefined : 1,
      );
    }
  });

  test.each([
    ["Boy", 2010],
    ["Natascha Kampusch - 3096 Tage Gefangenschaft", 2010],
  ] as const)(
    "a single result for %s cannot settle a documented collision",
    async (title, year) => {
      const film = movie(1, title, year);
      const result = await evaluate(title, [film]);
      expect(result.decisionReason).toBe("ambiguous");
      expect(result.acceptedCandidate).toBeNull();
      expect(
        (await new TmdbMovieMatcher().evaluate(title, { productionYear: year }))
          .acceptedCandidate?.tmdbMovieId,
      ).toBe(1);
    },
  );

  test("mixed documentary metadata cannot establish a feature film alias", async () => {
    const film = movie(2, "3096 Tage", 2013);
    const cast = ["Erni Mangold", "Thure Lindhardt"];
    const director = "Sherry Hormann";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/search/movie")
          ? { results: [film] }
          : url.pathname.endsWith("/alternative_titles")
            ? { titles: [] }
            : {
                ...film,
                runtime: 111,
                credits: {
                  cast: cast.map((name) => ({ name })),
                  crew: [{ name: director, job: "Director" }],
                },
              },
      ),
    );
    const evidence = {
      productionYear: 2013,
      runtimeMinutes: 111,
      director,
      cast,
    };
    const matcher = new TmdbMovieMatcher();
    expect(
      (
        await matcher.evaluate(
          "Natascha Kampusch - 3096 Tage Gefangenschaft",
          evidence,
        )
      ).acceptedCandidate,
    ).toBeNull();
    expect(
      (await matcher.evaluate(film.title, evidence)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(2);
  });

  test("checks festival titles for collisions beyond the German page", async () => {
    mockTmdb((url) =>
      Response.json({
        results:
          url.searchParams.get("language") === "en-US"
            ? [movie(2, "Pacific", 2026, "Pacífico")]
            : [movie(1, "Pacific", 2006)],
      }),
    );
    const result = await new TmdbMovieMatcher().evaluate("Pacific (FFF27)");
    expect(result.decisionReason).toBe("ambiguous");
    expect(result.acceptedCandidate).toBeNull();
  });

  test("preserves installment numbers when stripping festival labels", async () => {
    const listing = "In a Violent Nature 2 (FFF27)";
    const other = [
      movie(1, "In a Violent Nature", 2024),
      movie(3, "In a Violent Nature: Part 3", 2029),
    ];
    expect((await evaluate(listing, other)).acceptedCandidate).toBeNull();
    expect(
      (
        await evaluate(listing, [
          ...other,
          movie(2, "In a Violent Nature: Part 2", 2027),
        ])
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(2);
  });

  test("verifies both halves of a bilingual listing against one ID", async () => {
    mockTmdb((url) =>
      Response.json({
        results: [
          movie(
            1,
            url.searchParams.get("language") === "en-US"
              ? "Dandelion's Odyssey"
              : "Planètes",
            2026,
            "Planètes",
          ),
        ],
        titles: [],
      }),
    );
    const result = await new TmdbMovieMatcher().evaluate(
      "Dandelion's Odyssey – Planètes",
    );
    expect(result.acceptedCandidate?.tmdbMovieId).toBe(1);
  });

  test.each([
    [
      "Ach, diese Lücke, diese entsetzliche Lücke",
      "Ach diese Lücke diese entsetzliche Lücke",
      "Ach, diese Lücke, diese entsetzliche Lücke",
    ],
    ["Wie verhext (FK)", "Wie verhext", "Wie verhext"],
    [
      "Vier Fäuste für ein Hallelujah",
      "Vier Fäuste für ein Halleluja",
      "Vier Fäuste für ein Halleluja",
    ],
  ])(
    "retrieves %s even when literal search fails",
    async (listing, query, display) => {
      mockTmdb((url) =>
        Response.json({
          results:
            url.searchParams.get("query") === query
              ? [movie(1, display, 2026)]
              : [],
        }),
      );
      expect(
        (await new TmdbMovieMatcher().evaluate(listing)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(1);
    },
  );

  test.each([
    ["NO GOOD MEN (OmU)", "No Good Men", "終わらないセックス"],
    ["Block 10", "Block 10", "بلوک ده"],
    ["Crazy Christmas - Ukrainian Cinema", "Crazy Christmas", "Скажене Різдво"],
  ])(
    "checks English aliases for untranslated results: %s",
    async (listing, english, original) => {
      const other = movie(1, english, 2026);
      let competing = false;
      mockTmdb((url) => {
        const translated = url.searchParams.get("language") === "en-US";
        const film = movie(2, translated ? english : original, 1995, original);
        return Response.json({
          results: competing
            ? translated
              ? [film, other]
              : [other, film]
            : [film],
          titles: [],
        });
      });
      expect(
        (await new TmdbMovieMatcher().evaluate(listing)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(2);
      competing = true;
      expect(
        (await new TmdbMovieMatcher().evaluate(listing)).decisionReason,
      ).toBe("ambiguous");
    },
  );

  test("La Haine needs production context even when only one version has a German translation", async () => {
    const films = [
      movie(406, "Hass", 1995, "La Haine", 12),
      movie(1259261, "La Haine", 2021),
    ];
    expect((await evaluate("La Haine", films)).decisionReason).toBe(
      "ambiguous",
    );
    const matcher = new TmdbMovieMatcher();
    const reissue = { originalTitle: "LA HAINE (1995) (RE)" };
    expect(
      (await matcher.evaluate("La Haine", reissue)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(406);
    expect(
      (await matcher.evaluate("La Haine", { originalTitle: "LA HAINE" }))
        .decisionReason,
    ).toBe("ambiguous");
    expect(
      (await matcher.evaluate("La Haine (2021)", reissue)).decisionReason,
    ).toBe("conflicting-year");
    expect(
      (await matcher.evaluate("La Haine", { ...reissue, productionYear: 2021 }))
        .decisionReason,
    ).toBe("conflicting-year");
  });

  test("festival translations need the programme, complete title pair and corroborating credits", async () => {
    const film = movie(1, "Siblings", 2025, "La vita da grandi");
    const pair = "La vita da grandi [Das Leben als Erwachsene]";
    let director = "Greta Scarano";
    let runtime = 95;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/search/movie"))
        return Response.json({
          results:
            url.searchParams.get("query") === film.original_title ? [film] : [],
        });
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json({
        runtime,
        credits: { crew: [{ job: "Director", name: director }] },
      });
    });
    const match = async (title: string) =>
      (await new TmdbMovieMatcher().evaluate(title)).acceptedCandidate
        ?.tmdbMovieId;
    const listing = `Cinema! Italia!: ${pair}`;
    expect(await match(listing)).toBe(1);
    expect(await match(pair)).toBeUndefined();
    expect(
      await match("Cinema! Italia!: La vita da grandi [Gut für alle]"),
    ).toBeUndefined();
    runtime = 101;
    expect(await match(listing)).toBeUndefined();
    runtime = 95;
    director = "Rocco Papaleo";
    expect(await match(listing)).toBeUndefined();
  });

  test("a live score cannot use a director credit from another remake", async () => {
    const title = "Chaplin's The Gold Rush with Live Orchestra";
    const films = [
      movie(1, "The Gold Rush", 2006),
      movie(2, "Goldrausch", 1925, "The Gold Rush"),
    ];
    let directors = ["Randall MacLowry", "Charlie Chaplin"];
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname.endsWith("/search/movie"))
        return Response.json({
          results:
            url.searchParams.get("query") === "The Gold Rush" ? films : [],
        });
      const name = directors[Number(url.pathname.split("/").at(-1)) - 1];
      return Response.json({
        credits: { crew: name ? [{ job: "Director", name }] : [] },
      });
    });
    expect(
      (await new TmdbMovieMatcher().evaluate(title)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(2);
    directors = ["Other Chaplin", "Charlie Chaplin"];
    expect((await new TmdbMovieMatcher().evaluate(title)).decisionReason).toBe(
      "ambiguous",
    );
    directors = [];
    expect(
      (await new TmdbMovieMatcher().evaluate(title)).acceptedCandidate,
    ).toBeNull();
  });

  test("a stripped screening label cannot select a similar but different film", async () => {
    const result = await evaluate(
      "PICCADILLY Stummfilmkonzert mit Tuten&Blasen",
      [movie(1, "Piccadilly Jim", 2005, undefined, 150)],
    );
    expect(result.acceptedCandidate).toBeNull();
  });

  test("a localized series title must belong to the same TMDB identity", async () => {
    const title = "Forman & Friends: Larks on a String";
    const film = movie(1, "Lerchen am Faden", 1990, "Skřivánci na niti");
    let id = 2;
    mockTmdb((url) =>
      Response.json({
        results:
          url.searchParams.get("language") === "en-US"
            ? [movie(id, "Larks on a String", 1990)]
            : [film],
        titles: [],
      }),
    );
    const rejected = await new TmdbMovieMatcher().evaluate(title);
    expect(rejected.acceptedCandidate).toBeNull();
    // The benchmark must distinguish an English-only search hit from a
    // candidate eligible for scoring, even when neither is accepted.
    expect(rejected.retrievedIds).toEqual([1, 2]);
    expect(rejected.candidates?.map((item) => item.tmdbMovieId)).toEqual([1]);
    id = 1;
    expect(
      (await new TmdbMovieMatcher().evaluate(title)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(1);
  });

  test("same-title remakes remain ambiguous under screening labels and dotless i folding", async () => {
    for (const [title, a, b] of [
      [
        "Crazy Christmas - Ukrainian Cinema",
        "Crazy Christmas",
        "Crazy Christmas",
      ],
      ["2 Aile Arasinda", "2 Aile Arasinda", "2 Aile Arasında"],
    ] as const) {
      expect(
        (await evaluate(title, [movie(1, a, 2026), movie(2, b, 1998)]))
          .decisionReason,
      ).toBe("ambiguous");
    }
  });

  test("a cast prefix needs the complete title and a unique credited actor match", async () => {
    const films = [
      movie(1, "The Italian Job", 2003),
      movie(2, "Charlie staubt Millionen ab", 1969, "The Italian Job"),
    ];
    let sharedCast = false;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname.endsWith("/search/movie"))
        return Response.json({
          results:
            url.searchParams.get("query") === "The Italian Job" ? films : [],
        });
      const name =
        sharedCast || url.pathname.endsWith("/2")
          ? "Michael Caine"
          : "Mark Wahlberg";
      return Response.json({ credits: { cast: [{ name }], crew: [] } });
    });
    const matcher = new TmdbMovieMatcher();
    const title = "Michael Caine: The Italian Job";
    expect((await matcher.evaluate(title)).acceptedCandidate?.tmdbMovieId).toBe(
      2,
    );
    expect(
      (await matcher.evaluate("Mark Wahlberg: The Italian Job"))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(1);
    expect(
      (await matcher.evaluate("Michael Keaton: The Italian Job"))
        .acceptedCandidate,
    ).toBeNull();
    sharedCast = true;
    expect((await new TmdbMovieMatcher().evaluate(title)).decisionReason).toBe(
      "ambiguous",
    );
  });

  test("bracketed translations must both name the same film", async () => {
    const film = movie(1, "Das Wunder von Mailand", 1951, "Miracolo a Milano");
    mockTmdb((url) =>
      Response.json({
        results: url.searchParams.get("query") === film.title ? [film] : [],
        titles: [],
      }),
    );
    expect(
      (
        await new TmdbMovieMatcher().evaluate(
          "Miracolo a Milano [Das Wunder von Mailand]",
        )
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(1);
    expect(
      (
        await evaluate("Miracolo a Milano [Das Wunder von Berlin]", [
          film,
          movie(2, "Das Wunder von Berlin", 2008),
        ])
      ).acceptedCandidate,
    ).toBeNull();
    expect(
      (await evaluate("Das Wunder von Mailand [Miracolo a Milano II]", [film]))
        .acceptedCandidate,
    ).toBeNull();
  });

  test("presentation labels discover complete titles even when the raw query returns nothing", async () => {
    const film = movie(1, "Das Boot", 1981);
    mockTmdb((url) =>
      Response.json({
        results: url.searchParams.get("query") === film.title ? [film] : [],
        titles: [],
      }),
    );
    for (const title of [
      "45 Jahre Das Boot",
      "Das Boot – Eine wahre Geschichte",
      "Das Boot – Director’s Cut",
    ]) {
      const result = await new TmdbMovieMatcher().evaluate(title);
      expect(result.acceptedCandidate?.tmdbMovieId).toBe(film.id);
    }
  });

  test("presentation labels cannot erase installments or resolve competing full titles", async () => {
    const film = movie(1, "Das Boot", 1981);
    for (const title of [
      "40 Jahre Das Boot II",
      "Das Boot II - Eine wahre Geschichte",
      "Das Boot II - Director's Cut",
      "12 Jahre Das Boot",
      "Das Boot - Eine andere Geschichte",
    ]) {
      expect((await evaluate(title, [film])).acceptedCandidate).toBeNull();
    }
    const title = "40 Jahre Das Boot";
    for (const other of [movie(2, title, 2021), movie(3, "Das Boot", 2018)]) {
      expect((await evaluate(title, [film, other])).decisionReason).toBe(
        "ambiguous",
      );
    }
  });

  test("same-title conflicts anywhere on the full page are order independent", async () => {
    const original = movie(670, "Oldboy", 2003, "올드보이", 150);
    const remake = movie(87516, "Oldboy", 2013);
    const unrelated = Array.from({ length: 6 }, (_, index) =>
      movie(100 + index, `Unrelated film ${index + 10}`, 2020),
    );
    for (const page of [
      [original, ...unrelated, remake],
      [original, remake, ...unrelated],
      [remake, ...unrelated, original],
    ]) {
      const result = await evaluate("Oldboy", page);
      expect(result.acceptedCandidate).toBeNull();
      expect(result.decisionReason).toBe("ambiguous");
      expect(result.candidates).toHaveLength(8);
    }
  });

  test("an unambiguous identity beyond position seven can still match", async () => {
    const result = await evaluate("Oldboy (2003)", [
      ...Array.from({ length: 7 }, (_, index) =>
        movie(100 + index, `Unrelated film ${index + 10}`, 2003),
      ),
      movie(670, "Oldboy", 2003, "올드보이"),
    ]);
    expect(result.acceptedCandidate?.tmdbMovieId).toBe(670);
  });

  test.each([
    {
      title: "Vaiana",
      originalTitle: "Moana",
      director: "Thomas Kail",
      productionYear: 2002,
      releaseYear: 2026,
      date: "2026-07-09",
      runtime: 115,
      id: 1108427,
    },
    {
      title: "Vaiana",
      tmdbTitle: "Vaiana - Realverfilmung",
      originalTitle: "Moana",
      director: "Thomas Kail",
      productionYear: 2002,
      releaseYear: 2026,
      date: "2026-07-09",
      runtime: 115,
      id: 1108427,
    },
    {
      title: "Edmund und Luzie - Winterabenteuer",
      originalTitle: "L'Hiver d'Edmond et Lucy",
      director: "François Narboux",
      productionYear: 2026,
      releaseYear: 2023,
      date: "2026-10-22",
      runtime: 45,
      id: 1202205,
    },
  ])(
    "requires independently recorded German theatrical date and complete identity for $title",
    async (film) => {
      let country = "DE";
      let type = 3;
      let recordedDate: string = film.date;
      let knownRuntime = true;
      let ambiguous = false;
      let recordedAlias = true;
      mockTmdb((url) => {
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({
            titles: recordedAlias ? [{ title: film.title }] : [],
          });
        if (url.pathname.startsWith("/3/person/"))
          return Response.json({ id: 1, also_known_as: [] });
        if (url.pathname.startsWith("/3/movie/"))
          return Response.json({
            runtime:
              knownRuntime &&
              (film.id !== 1202205 ||
                url.searchParams.get("language") === "de-DE")
                ? film.runtime
                : 0,
            credits: {
              crew: [{ id: 1, name: film.director, job: "Director" }],
            },
            release_dates: {
              results: [
                {
                  iso_3166_1: country,
                  release_dates: [
                    {
                      type,
                      release_date: `${url.pathname.endsWith("/99") ? "1995-01-01" : recordedDate}T00:00:00.000Z`,
                    },
                  ],
                },
              ],
            },
          });
        // A production-year-filtered search cannot discover the correct film.
        return Response.json({
          results: url.searchParams.has("year")
            ? []
            : [
                movie(
                  film.id,
                  film.tmdbTitle ?? film.title,
                  film.releaseYear,
                  film.originalTitle,
                ),
                movie(99, film.title, 1995, film.originalTitle),
                ...(ambiguous
                  ? [
                      movie(
                        100,
                        film.tmdbTitle ?? film.title,
                        film.releaseYear,
                        film.originalTitle,
                      ),
                    ]
                  : []),
              ],
        });
      });
      const evidence = {
        productionYear: film.productionYear,
        originalTitle: film.originalTitle,
        director: film.director,
        runtimeMinutes: film.runtime,
        germanTheatricalReleaseDate: film.date,
      };
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate(film.title, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(film.id);
      if (film.tmdbTitle) {
        recordedAlias = false;
        expect(
          (await new TmdbMovieMatcher().evaluate(film.title, evidence))
            .acceptedCandidate,
        ).toBeNull();
        recordedAlias = true;
      }
      for (const changed of [
        { germanTheatricalReleaseDate: undefined },
        { germanTheatricalReleaseDate: "2026-07-10" },
        { originalTitle: "Another Original" },
        { director: undefined },
        { director: "Another Director" },
        { runtimeMinutes: undefined },
        { runtimeMinutes: film.runtime + 6 },
      ])
        expect(
          (await matcher.evaluate(film.title, { ...evidence, ...changed }))
            .acceptedCandidate,
        ).toBeNull();
      expect(
        (
          await matcher.evaluate(
            `${film.title} (${film.productionYear})`,
            evidence,
          )
        ).acceptedCandidate,
      ).toBeNull();
      for (const invalid of [
        "foreign",
        "digital",
        "premiere",
        "wrong-date",
        "unknown-runtime",
        "ambiguous",
      ]) {
        country = invalid === "foreign" ? "FR" : "DE";
        type = invalid === "digital" ? 4 : invalid === "premiere" ? 1 : 3;
        recordedDate = invalid === "wrong-date" ? "2026-10-23" : film.date;
        knownRuntime = invalid !== "unknown-runtime";
        ambiguous = invalid === "ambiguous";
        expect(
          (await new TmdbMovieMatcher().evaluate(film.title, evidence))
            .acceptedCandidate,
        ).toBeNull();
      }
    },
    30_000,
  );

  test("uses credited person aliases without guessing initials or dropping co-directors", async () => {
    let unavailable = false;
    mockTmdb((url) => {
      if (url.pathname === "/3/person/4259335")
        return unavailable
          ? new Response("Unavailable", { status: 503 })
          : Response.json({
              id: 4259335,
              also_known_as: ["Krysianna B. Papadakis"],
            });
      if (url.pathname === "/3/person/4259336")
        return Response.json({ id: 4259336, also_known_as: [] });
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json(
        url.pathname === "/3/movie/1518731"
          ? {
              runtime: 121,
              credits: {
                crew: [
                  { id: 4259335, name: "Krysianna Papadakis", job: "Director" },
                  { id: 4259336, name: "Stergios Dinopoulos", job: "Director" },
                ],
              },
              release_dates: {
                results: [{ release_dates: [{ release_date: "2025-08-27" }] }],
              },
            }
          : { results: [movie(1518731, "Bearcave", 2026)] },
      );
    });
    const matcher = new TmdbMovieMatcher();
    const evidence = {
      productionYear: 2025,
      runtimeMinutes: 121,
      director: "Krysianna B. Papadakis und Stergios Dinopoulos",
    };
    expect(
      (await matcher.evaluate("Bearcave (OmU)", evidence)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(1518731);
    for (const director of [
      "Krysianna C. Papadakis und Stergios Dinopoulos",
      "Krysianna B. Papadakis und Another Director",
    ])
      expect(
        (await matcher.evaluate("Bearcave (OmU)", { ...evidence, director }))
          .acceptedCandidate,
      ).toBeNull();
    unavailable = true;
    await expect(
      new TmdbMovieMatcher().evaluate("Bearcave (OmU)", evidence),
    ).rejects.toThrow("TMDB person aliases failed (503)");
  });

  test("accepts a director's initials only when they fit the credited name", async () => {
    let directors = ["Jean-Pierre Jeunet"];
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json(
        url.pathname === "/3/movie/1"
          ? {
              id: 1,
              runtime: 132,
              credits: {
                crew: directors.map((name) => ({ name, job: "Director" })),
              },
            }
          : { results: [movie(1, "Cambiare l'acqua ai fiori", 2026)] },
      );
    });
    const accepts = async (director: string) =>
      Boolean(
        (
          await new TmdbMovieMatcher().evaluate(
            "CAMBIARE L'ACQUA AI FIORI - V. O.",
            { director },
          )
        ).acceptedCandidate,
      );
    expect(await accepts("J. P. Jeunet")).toBe(true);
    expect(await accepts("J. L. Jeunet")).toBe(false);
    expect(await accepts("J. P. Jeunot")).toBe(false);
    expect(await accepts("J. P. J.")).toBe(false);
    directors = ["Joe Russo", "Anthony Russo"];
    expect(await accepts("A. Russo, J. Russo")).toBe(true);
    expect(await accepts("A. Russo, M. Russo")).toBe(false);
  });

  test("preserves alternative source director claims without bypassing ambiguity or other evidence", async () => {
    let ambiguous = false;
    mockTmdb((url) => {
      if (url.pathname.startsWith("/3/person/"))
        return Response.json({ id: 5125, also_known_as: ["Fatih Akın"] });
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json(
        url.pathname.startsWith("/3/movie/")
          ? {
              runtime: 106,
              credits: {
                crew: [{ id: 5125, job: "Director", name: "Fatih Akin" }],
              },
            }
          : {
              results: [
                movie(1447206, "Geister", 2026),
                ...(ambiguous ? [movie(1447207, "Geister", 2026)] : []),
              ],
            },
      );
    });
    const matcher = new TmdbMovieMatcher();
    const evidence = {
      productionYear: 2026,
      runtimeMinutes: 105,
      director: "Fathi Akin",
    };
    expect(
      (await matcher.evaluate("Geister", evidence)).acceptedCandidate,
    ).toBeNull();
    const corroborated = { ...evidence, directorAlternatives: ["Fatih Akin"] };
    expect(
      (await matcher.evaluate("Geister", corroborated)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(1447206);
    for (const conflicting of [
      { ...corroborated, directorAlternatives: ["Another Director"] },
      { ...corroborated, runtimeMinutes: 120 },
      { ...corroborated, productionYear: 2024 },
      { ...corroborated, originalTitle: "Another film" },
    ])
      expect(
        (await matcher.evaluate("Geister", conflicting)).acceptedCandidate,
      ).toBeNull();
    ambiguous = true;
    expect(
      (await new TmdbMovieMatcher().evaluate("Geister", corroborated))
        .acceptedCandidate,
    ).toBeNull();
  });

  test("matches transliterated Polish director credits without accepting a different director", async () => {
    mockTmdb((url) =>
      Response.json(
        url.pathname === "/3/movie/1299799"
          ? {
              runtime: 114,
              credits: {
                crew: [{ job: "Director", name: "Michał Kwieciński" }],
              },
            }
          : { results: [movie(1299799, "Chopin, Chopin!", 2025)] },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    expect(
      (
        await matcher.evaluate("Chopin, Chopin!", {
          director: "Michal Kwiecinski",
          runtimeMinutes: 114,
        })
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(1299799);
    expect(
      (
        await matcher.evaluate("Chopin, Chopin!", {
          director: "Another Director",
          runtimeMinutes: 114,
        })
      ).acceptedCandidate,
    ).toBeNull();
  });

  test.each([
    [558582, "First Cow", "First Cow", 2019, 2020, "Kelly Reichardt", 122],
    [
      1299799,
      "Chopin - Eine Sonate in Paris",
      "Chopin, Chopin!",
      2026,
      2025,
      "Michał Kwieciński",
      114,
    ],
  ] as const)(
    "corroborates a one-year production/release difference for native identity %s",
    async (
      id,
      title,
      originalTitle,
      productionYear,
      releaseYear,
      director,
      runtime,
    ) => {
      mockTmdb((url) => {
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({ titles: [] });
        const candidate = movie(id, title, releaseYear, originalTitle);
        return Response.json(
          url.pathname === `/3/movie/${id}`
            ? {
                ...candidate,
                runtime,
                genres: [],
                credits: { crew: [{ job: "Director", name: director }] },
              }
            : { results: [candidate] },
        );
      });
      const matcher = new TmdbMovieMatcher();
      const evidence = {
        tmdbId: id,
        originalTitle,
        productionYear,
        director,
        runtimeMinutes: runtime,
      };
      expect(
        (await matcher.evaluate(title, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(id);
      for (const contradictory of [
        { ...evidence, director: "Another Director" },
        { ...evidence, director: undefined },
        { ...evidence, runtimeMinutes: runtime + 6 },
        { ...evidence, runtimeMinutes: undefined },
        { ...evidence, productionYear: releaseYear - 2 },
        { ...evidence, tmdbId: undefined },
      ]) {
        expect(
          (await matcher.evaluate(title, contradictory)).acceptedCandidate,
        ).toBeNull();
      }
      expect(
        (await matcher.evaluate(`${title} (${productionYear})`, evidence))
          .acceptedCandidate,
      ).toBeNull();
    },
  );

  test.each([0, null])(
    "does not reject a corroborated film when TMDB runtime is unknown (%s)",
    async (runtime) => {
      mockTmdb((url) =>
        Response.json(
          url.pathname === "/3/movie/1525072"
            ? {
                runtime,
                credits: {
                  crew: [{ job: "Director", name: "Bora Dağtekin" }],
                },
              }
            : { results: [movie(1525072, "Der perfekte Urlaub", 2026)] },
        ),
      );
      const matcher = new TmdbMovieMatcher();
      expect(
        (
          await matcher.evaluate("Der perfekte Urlaub", {
            productionYear: 2026,
            runtimeMinutes: 125,
            director: "Bora Dagtekin",
          })
        ).acceptedCandidate?.tmdbMovieId,
      ).toBe(1525072);
      expect(
        (
          await matcher.evaluate("Der perfekte Urlaub", {
            productionYear: 2026,
            runtimeMinutes: 125,
            director: "Another Director",
          })
        ).acceptedCandidate,
      ).toBeNull();
    },
  );

  test.each([
    [1366, "Rocky", "Rocky", 1976, 114, 118, 120],
    [1477104, "Shaun", "Shaun", 2026, 80, 91, 81],
    [
      1477104,
      "Shaun das Schaf - Spuk im Kürbisfeld",
      "Shaun the Sheep: The Beast of Mossy Bottom",
      2026,
      91,
      91,
      81,
    ],
  ] as const)(
    "corroborates runtime against default and regional metadata for %s",
    async (
      id,
      title,
      originalTitle,
      year,
      runtime,
      localRuntime,
      defaultRuntime,
    ) => {
      mockTmdb((url) =>
        Response.json(
          url.pathname.endsWith("/alternative_titles")
            ? { titles: [] }
            : url.pathname === `/3/movie/${id}`
              ? {
                  ...movie(id, title, year, originalTitle),
                  genres: [],
                  runtime:
                    url.searchParams.get("language") === "de-DE"
                      ? localRuntime
                      : defaultRuntime,
                }
              : { results: [movie(id, title, year, originalTitle)] },
        ),
      );
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate(title, { runtimeMinutes: runtime }))
          .acceptedCandidate?.tmdbMovieId,
      ).toBe(id);
      expect(
        (
          await new TmdbMovieMatcher().evaluate(title, {
            tmdbId: id,
            runtimeMinutes: runtime,
          })
        ).acceptedCandidate?.tmdbMovieId,
      ).toBe(id);
      expect(
        (
          await matcher.evaluate(title, {
            runtimeMinutes: Math.max(localRuntime, defaultRuntime) + 6,
          })
        ).acceptedCandidate,
      ).toBeNull();
    },
  );

  test("uses explicit extended-cut evidence without ignoring ordinary runtime or identity conflicts", async () => {
    const title = "Der Herr der Ringe - Die Gefährten";
    const originalTitle = "The Lord of the Rings: The Fellowship of the Ring";
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json(
        url.pathname === "/3/movie/120"
          ? {
              runtime: 179,
              credits: { crew: [{ job: "Director", name: "Peter Jackson" }] },
            }
          : { results: [movie(120, title, 2001, originalTitle)] },
      );
    });
    const matcher = new TmdbMovieMatcher();
    const evidence = { originalTitle, runtimeMinutes: 227 };
    expect(
      (await matcher.evaluate(title, { ...evidence, edition: "extended" }))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(120);
    expect(
      (await matcher.evaluate(`${title} (Extended Version)`, evidence))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(120);
    for (const contradictory of [
      evidence,
      { ...evidence, edition: "extended" as const, runtimeMinutes: 120 },
      { ...evidence, edition: "extended" as const, originalTitle: undefined },
      {
        ...evidence,
        edition: "extended" as const,
        director: "Another Director",
      },
      {
        ...evidence,
        edition: "extended" as const,
        originalTitle: "The Lord of the Rings: The Two Towers",
      },
    ]) {
      expect(
        (await matcher.evaluate(title, contradictory)).acceptedCandidate,
      ).toBeNull();
    }
  }, 15_000);

  test("matches the 150-minute Cinfinity Doomsday listing to the 165-minute TMDB record", async () => {
    const title = "AVENGERS: DOOMSDAY";
    const evidence = {
      director: "Joe Russo, Anthony Russo",
      runtimeMinutes: 150,
    };
    let candidateId = 1003596;
    mockTmdb((url) =>
      Response.json(
        url.pathname === `/3/movie/${candidateId}`
          ? {
              runtime: 165,
              credits: {
                crew: ["Anthony Russo", "Joe Russo"].map((name) => ({
                  job: "Director",
                  name,
                })),
              },
            }
          : { results: [movie(candidateId, "Avengers: Doomsday", 2026)] },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate?.tmdbMovieId,
    ).toBe(1003596);
    for (const conflicting of [
      { ...evidence, runtimeMinutes: 145 },
      { ...evidence, director: "Different Director" },
      { ...evidence, director: undefined },
    ]) {
      expect(
        (await matcher.evaluate(title, conflicting)).acceptedCandidate,
      ).toBeNull();
    }
    candidateId = 987654;
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence))
        .acceptedCandidate,
    ).toBeNull();
  });

  test("complete titles, year and director cannot override an unexplained runtime conflict", async () => {
    const title = "Die Tribute von Panem: The Ballad of Songbirds and Snakes";
    const originalTitle = "The Hunger Games: The Ballad of Songbirds & Snakes";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : url.pathname === "/3/movie/695721"
            ? {
                runtime: 157,
                credits: {
                  crew: [{ job: "Director", name: "Francis Lawrence" }],
                },
              }
            : { results: [movie(695721, title, 2023, originalTitle)] },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const evidence = {
      originalTitle,
      productionYear: 2023,
      director: "Francis Lawrence",
      runtimeMinutes: 165,
    };
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate,
    ).toBeNull();
    expect(
      (await matcher.evaluate(title, { ...evidence, runtimeMinutes: 10 }))
        .acceptedCandidate,
    ).toBeNull();
    expect(
      (await matcher.evaluate(title, { ...evidence, runtimeMinutes: 162 }))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(695721);
    expect(
      (await matcher.evaluate(title, { ...evidence, runtimeMinutes: 163 }))
        .acceptedCandidate,
    ).toBeNull();
    for (const incompleteOrConflicting of [
      { ...evidence, originalTitle: undefined },
      { ...evidence, productionYear: undefined },
      { ...evidence, director: undefined },
      {
        ...evidence,
        originalTitle: "The Hunger Games: Sunrise on the Reaping",
      },
      { ...evidence, productionYear: 2022 },
      { ...evidence, director: "Different Director" },
    ]) {
      expect(
        (await matcher.evaluate(title, incompleteOrConflicting))
          .acceptedCandidate,
      ).toBeNull();
    }
    expect(
      (await matcher.evaluate("Unlisted translation", evidence))
        .acceptedCandidate,
    ).toBeNull();
  }, 15_000);

  test("missing director credits neither contradict a film nor corroborate a year mismatch or ambiguity", async () => {
    const title = "Stray Kids World Tour 'RUN IT' LIVE VIEWING";
    let director: string | undefined;
    let ambiguous = false;
    mockTmdb((url) => {
      const candidate = movie(1795555, title, 2026);
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname.startsWith("/3/movie/"))
        return Response.json({
          ...candidate,
          genres: [],
          runtime: 195,
          credits: {
            crew: director ? [{ job: "Director", name: director }] : [],
          },
        });
      return Response.json({
        results: ambiguous
          ? [candidate, movie(1795556, title, 2026)]
          : [candidate],
      });
    });
    const evidence = {
      originalTitle: title,
      director: "JYP Entertainment",
      runtimeMinutes: 195,
    };
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(1795555);
    expect(
      (
        await new TmdbMovieMatcher().evaluate(title, {
          ...evidence,
          tmdbId: 1795555,
          productionYear: 2025,
        })
      ).acceptedCandidate,
    ).toBeNull();
    director = "Different Director";
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence))
        .acceptedCandidate,
    ).toBeNull();
    director = undefined;
    ambiguous = true;
    const result = await new TmdbMovieMatcher().evaluate(title, evidence);
    expect(result.acceptedCandidate).toBeNull();
    expect(result.decisionReason).toBe("ambiguous");
  });

  test("does not mislabel a rejected film as a missing poster on an unrelated candidate", async () => {
    const title = "Der Herr der Ringe - Die Gefährten";
    const originalTitle = "The Lord of the Rings: The Fellowship of the Ring";
    mockTmdb((url) =>
      Response.json(
        url.pathname === "/3/movie/120"
          ? { runtime: 179 }
          : url.pathname.endsWith("/alternative_titles")
            ? { titles: [] }
            : {
                results: [
                  movie(120, title, 2001, originalTitle),
                  {
                    ...movie(1434460, "Herr der Ringe", 2025),
                    poster_path: null,
                  },
                ],
              },
      ),
    );
    const result = await new TmdbMovieMatcher().evaluate(title, {
      originalTitle,
      runtimeMinutes: 227,
    });
    expect(result.acceptedCandidate).toBeNull();
    expect(result.decisionReason).toBe("identity-evidence-conflict");
  });

  test("director evidence disambiguates Emil without an unreliable provider year", async () => {
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname.startsWith("/3/movie/")) {
        const current = url.pathname === "/3/movie/1426805";
        return Response.json({
          runtime: current ? 101 : 111,
          credits: {
            crew: [
              {
                job: "Director",
                name: current ? "David Dietl" : "Franziska Buch",
              },
            ],
          },
        });
      }
      return Response.json({
        results: [
          movie(10556, "Emil und die Detektive", 2001, undefined, 150),
          movie(1426805, "Emil und die Detektive", 2026),
        ],
      });
    });
    expect(
      (
        await new TmdbMovieMatcher().evaluate("Emil und die Detektive", {
          originalTitle: "Emil und die Detektive",
          runtimeMinutes: 96,
          director: "David Dietl",
        })
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(1426805);
  });

  test("verifies a provider's English original title against the same ID", async () => {
    let englishId = 18;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      const de = url.searchParams.get("language") === "de-DE";
      return Response.json({
        ...movie(
          de ? 18 : englishId,
          de ? "Das fünfte Element" : "The Fifth Element",
          1997,
          "Le Cinquième Élément",
        ),
        genres: [],
      });
    });
    const evidence = {
      tmdbId: 18,
      originalTitle: "The Fifth Element",
    };
    const match = async () =>
      (await new TmdbMovieMatcher().evaluate("Das fünfte Element", evidence))
        .acceptedCandidate;
    expect((await match())?.tmdbMovieId).toBe(18);
    englishId = 19;
    expect(await match()).toBeNull();
  });

  test("uses exact original director credits without guessing name order or ignoring a co-director", async () => {
    mockTmdb(() =>
      Response.json({
        ...movie(1, "Bearcave", 2026),
        genres: [],
        credits: {
          crew: [
            {
              job: "Director",
              name: "Stergios Dinopoulos",
              original_name: "Στέργιος Ντινόπουλος",
            },
            {
              job: "Director",
              name: "Krysianna Papadakis",
              original_name: "Χρυσιάννα Παπαδάκη",
            },
          ],
        },
      }),
    );
    const matcher = new TmdbMovieMatcher();
    const match = async (director: string) =>
      (await matcher.evaluate("Bearcave", { tmdbId: 1, director }))
        .acceptedCandidate;
    expect(
      (await match("Στέργιος Ντινόπουλος, Χρυσιάννα Παπαδάκη"))?.tmdbMovieId,
    ).toBe(1);
    expect(await match("Στέργιος Ντινόπουλος, Unknown Director")).toBeNull();
    expect(await match("Dinopoulos Stergios")).toBeNull();
  });

  test("a regional runtime must match exactly and belong to the same film and director", async () => {
    let id = 1;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      const film = movie(1, "Whalefall", 2026);
      return Response.json(
        url.pathname.includes("/search/")
          ? { results: [film] }
          : {
              ...film,
              id,
              runtime: 106,
              translations: { translations: [{ data: { runtime: 98 } }] },
              credits: { crew: [{ job: "Director", name: "Brian Duffield" }] },
            },
      );
    });
    const evidence = {
      originalTitle: "Whalefall",
      runtimeMinutes: 98,
      director: "Brian Duffield",
    };
    const match = async (change: Partial<typeof evidence> = {}) =>
      (
        await new TmdbMovieMatcher().evaluate("Whalefall", {
          ...evidence,
          ...change,
        })
      ).acceptedCandidate;
    expect((await match())?.tmdbMovieId).toBe(1);
    expect(await match({ runtimeMinutes: 99 })).toBeNull();
    expect(await match({ director: "Another Director" })).toBeNull();
    id = 2;
    expect(await match()).toBeNull();
  });

  test("only an official trailer with complete identity can correct a bad provider year", async () => {
    let official = true;
    const film = movie(1, "So klingt das Leben", 2025, "Rondallas");
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname.includes("/search/"))
        return Response.json({
          results: url.searchParams.has("year") ? [] : [film],
        });
      return Response.json({
        ...film,
        runtime: 112,
        credits: {
          crew: [{ job: "Director", name: "Daniel Sánchez Arévalo" }],
        },
        videos: {
          results:
            url.searchParams.get("language") === "de-DE"
              ? [
                  {
                    type: "Trailer",
                    site: "YouTube",
                    official,
                    key: "E8kG57naYyU",
                  },
                ]
              : [],
        },
      });
    });
    const evidence = {
      productionYear: 2028,
      originalTitle: "Rondallas",
      director: "Daniel Sánchez Arévalo",
      runtimeMinutes: 112,
      youtubeTrailerIds: ["E8kG57naYyU"],
    };
    const match = async (
      change: Partial<typeof evidence> = {},
      title = film.title,
    ) =>
      (await new TmdbMovieMatcher().evaluate(title, { ...evidence, ...change }))
        .acceptedCandidate;
    expect((await match())?.tmdbMovieId).toBe(1);
    expect(await match({}, "So klingt das Leben (2028)")).toBeNull();
    expect(await match({ runtimeMinutes: 118 })).toBeNull();
    expect(await match({ director: "Another Director" })).toBeNull();
    expect(await match({ youtubeTrailerIds: ["xxxxxxxxxxx"] })).toBeNull();
    official = false;
    expect(await match()).toBeNull();
  });

  test("an earlier festival premiere needs the native ID and the earliest recorded date", async () => {
    let type = 1;
    mockTmdb((url) =>
      url.pathname.endsWith("/alternative_titles")
        ? Response.json({ titles: [] })
        : Response.json({
            ...movie(764, "Tanz der Teufel", 1983, "The Evil Dead"),
            genres: [],
            runtime: 85,
            credits: { crew: [{ job: "Director", name: "Sam Raimi" }] },
            release_dates: {
              results: [
                {
                  iso_3166_1: "US",
                  release_dates: [
                    { type, release_date: "1981-10-15" },
                    { type: 1, release_date: "1982-01-01" },
                  ],
                },
              ],
            },
          }),
    );
    const evidence = {
      tmdbId: 764,
      originalTitle: "The Evil Dead",
      productionYear: 1981,
      director: "Sam Raimi",
      runtimeMinutes: 85,
    };
    const match = async (change: Partial<typeof evidence> = {}) =>
      (
        await new TmdbMovieMatcher().evaluate("Tanz der Teufel", {
          ...evidence,
          ...change,
        })
      ).acceptedCandidate;
    expect((await match())?.tmdbMovieId).toBe(764);
    expect(await match({ productionYear: 1980 })).toBeNull();
    expect(await match({ director: "Another Director" })).toBeNull();
    type = 4;
    expect(await match()).toBeNull();
  });

  test("an original-only hit with unknown runtime cannot substitute for the localized title", async () => {
    const film = movie(1, "Papayas große Reise", 2026, "Papaya");
    const other = movie(2, "Papaya", 2015);
    let page = [other, film];
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : url.pathname.includes("/search/")
            ? { results: page }
            : { runtime: url.pathname.endsWith("/1") ? 75 : 0 },
      ),
    );
    const match = async () =>
      (
        await new TmdbMovieMatcher().evaluate(film.title, {
          originalTitle: "Papaya",
          runtimeMinutes: 75,
        })
      ).acceptedCandidate;
    expect((await match())?.tmdbMovieId).toBe(1);
    page = [other];
    expect(await match()).toBeNull();
    page = [film, { ...film, id: 3 }];
    expect(await match()).toBeNull();
  });

  test("native IDs can verify English festival and bilingual titles only on the same movie", async () => {
    let englishId = 1;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      const german = url.searchParams.get("language") === "de-DE";
      return Response.json({
        ...movie(
          german ? 1 : englishId,
          german ? "Planètes" : "Dandelion's Odyssey",
          2026,
          "Planètes",
        ),
        genres: [],
        runtime: 76,
      });
    });
    const evidence = {
      tmdbId: 1,
      originalTitle: "Planètes",
      runtimeMinutes: 75,
    };
    for (const title of [
      "Dandelion's Odyssey (FFF27)",
      "Dandelion's Odyssey – Planètes",
    ]) {
      englishId = 1;
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate(title, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(1);
      expect(
        (await matcher.evaluate(title, { ...evidence, runtimeMinutes: 110 }))
          .acceptedCandidate,
      ).toBeNull();
      englishId = 2;
      expect(
        (await new TmdbMovieMatcher().evaluate(title, evidence))
          .acceptedCandidate,
      ).toBeNull();
    }
  });

  test("a sibling in the production year cannot replace the named installment", async () => {
    const film = movie(7, "Rafadan Tayfa: Gordion", 2026);
    const sibling = movie(6, "Rafadan Tayfa: Kapadokya", 2025);
    let available = true;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname.includes("/search/"))
        return Response.json({
          results:
            url.searchParams.has("year") || !available ? [sibling] : [film],
        });
      return Response.json({
        ...film,
        runtime: url.searchParams.get("language") === "de-DE" ? 90 : 0,
        release_dates: {
          results: [
            {
              iso_3166_1: "DE",
              release_dates: [{ type: 3, release_date: "2026-12-24" }],
            },
          ],
        },
      });
    });
    const match = async (runtimeMinutes: number) =>
      (
        await new TmdbMovieMatcher().evaluate(film.title, {
          productionYear: 2025,
          runtimeMinutes,
        })
      ).acceptedCandidate;
    expect((await match(89))?.tmdbMovieId).toBe(7);
    expect(await match(88)).toBeNull();
    available = false;
    expect(await match(89)).toBeNull();
  });

  test("German home release years require native identity, exact runtime and no cinema opening", async () => {
    const film = movie(7, "Test Screening", 2024);
    let releases = [{ type: 4, release_date: "2026-11-06" }];
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : {
              ...film,
              genres: [],
              runtime: 92,
              credits: { crew: [{ job: "Director", name: "Clark Baker" }] },
              release_dates: {
                results: [{ iso_3166_1: "DE", release_dates: releases }],
              },
            },
      ),
    );
    const match = async (runtimeMinutes = 92, director = "Clark Baker") =>
      (
        await new TmdbMovieMatcher().evaluate(film.title, {
          tmdbId: 7,
          productionYear: 2026,
          originalTitle: film.title,
          director,
          runtimeMinutes,
        })
      ).acceptedCandidate;
    expect((await match())?.tmdbMovieId).toBe(7);
    expect(await match(93)).toBeNull();
    expect(await match(92, "Another Director")).toBeNull();
    releases = [{ type: 5, release_date: "2026-11-06" }];
    expect((await match())?.tmdbMovieId).toBe(7);
    releases.push({ type: 3, release_date: "2024-11-06" });
    expect(await match()).toBeNull();
  });

  test("a festival programme total needs the documented shorts, year and credits", async () => {
    const film = movie(7, "Mickey & Richard", 2026);
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : {
              ...film,
              genres: [],
              runtime: 70,
              credits: {
                crew: [
                  { job: "Director", name: "Ryan A. White" },
                  { job: "Director", name: "A.P. Pickle" },
                ],
              },
            },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const match = async (
      label: string,
      runtimeMinutes: number,
      director = "Ryan A. White, A.P. Pickle",
    ) =>
      (
        await matcher.evaluate(`${film.title} (${label})`, {
          tmdbId: 7,
          productionYear: 2026,
          originalTitle: film.title,
          director,
          runtimeMinutes,
        })
      ).acceptedCandidate;
    expect((await match("PFF26", 93))?.tmdbMovieId).toBe(7);
    expect(await match("PFF25", 93)).toBeNull();
    expect(await match("PFF26", 92)).toBeNull();
    expect(await match("PFF26", 93, "Another Director")).toBeNull();
  });

  test("playback conversion does not stack with the five-minute tolerance", async () => {
    const film = movie(7, "Das Deutsche Volk", 2025);
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : {
              ...film,
              genres: [],
              runtime: 132,
              credits: {
                crew: [{ job: "Director", name: "Marcin Wierzchowski" }],
              },
            },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const match = async (runtimeMinutes: number, director?: string) =>
      (
        await matcher.evaluate(film.title, {
          tmdbId: 7,
          productionYear: 2025,
          originalTitle: film.title,
          director,
          runtimeMinutes,
        })
      ).acceptedCandidate;
    expect((await match(138, "Marcin Wierzchowski"))?.tmdbMovieId).toBe(7);
    expect(await match(139, "Marcin Wierzchowski")).toBeNull();
    expect(await match(138)).toBeNull();
  });

  test.each([
    ["Kleine Geschichten", "Historias mínimas", "Carlos Sorin", 2002, 2002],
    ["Amore Carne", "Amore carne", "Pippo Delbono", 2011, 2013],
  ] as const)(
    "a year-free search for %s requires corroboration",
    async (title, original, director, productionYear, released) => {
      const film = movie(81, original, released);
      const cast = ["Ada Stein", "Ren Wu"];
      const evidence = { director, productionYear, runtimeMinutes: 92, cast };
      mockTmdb((url) => {
        if (url.pathname.endsWith("/search/movie")) {
          const query = url.searchParams;
          return Response.json({
            results:
              !query.has("year") &&
              !query.has("primary_release_year") &&
              query.get("query") === original
                ? [movie(82, original, 1999), film]
                : [],
          });
        }
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({ titles: [] });
        return Response.json({
          ...film,
          runtime: 90,
          credits: {
            cast: cast.map((name) => ({ name })),
            crew: [{ name: director, job: "Director" }],
          },
        });
      });
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate(title, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(81);
      for (const change of [
        { cast: ["Ada Stein", "Ada Stein"] },
        { director: "Other Person" },
        { runtimeMinutes: 96 },
      ]) {
        expect(
          (await matcher.evaluate(title, { ...evidence, ...change }))
            .acceptedCandidate,
        ).toBeNull();
      }
      if (released !== productionYear)
        expect(
          (await matcher.evaluate(`${title} (${productionYear})`, evidence))
            .acceptedCandidate,
        ).toBeNull();
    },
  );

  test.each([
    [
      "Les autres filles",
      "Les autres filles",
      2000,
      "Caroline Vignal",
      "Jean-Stéphane Brosse, Caroline Vignal",
      95,
      96,
    ],
    [
      "Leviathan",
      "Левиафан",
      2014,
      "Andrei Zvyagintsev",
      "Andrey Zvyagintsev",
      141,
      141,
    ],
    [
      "Rammstein - Live in Mexico City",
      "Rammstein: Live in Mexico City",
      2026,
      "Paul Dugdale",
      "Paul Dugdale",
      114,
      142,
    ],
  ] as const)(
    "documented roles and editions are limited to %s",
    async (
      title,
      original,
      productionYear,
      credited,
      director,
      runtimeMinutes,
      runtime,
    ) => {
      const film = movie(83, title, productionYear, original);
      const cast = ["Ada Stein", "Ren Wu"];
      const evidence = { director, productionYear, runtimeMinutes, cast };
      mockTmdb((url) =>
        Response.json(
          url.pathname.endsWith("/search/movie")
            ? { results: [film] }
            : url.pathname.endsWith("/alternative_titles")
              ? { titles: [] }
              : {
                  ...film,
                  runtime,
                  credits: {
                    cast: cast.map((name) => ({ name })),
                    crew: [{ name: credited, job: "Director" }],
                  },
                },
        ),
      );
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate(title, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(83);
      for (const change of [
        { director: `${director}, Other Person` },
        { cast: ["Ada Stein"] },
        { runtimeMinutes: runtimeMinutes - 8 },
      ]) {
        expect(
          (await matcher.evaluate(title, { ...evidence, ...change }))
            .acceptedCandidate,
        ).toBeNull();
      }
    },
  );

  describe("corroborated provider titles", () => {
    const cast = ["Ana Li", "Bo Young", "Cam West", "Dean Long", "Elle Ray"];
    const evidence = {
      director: "Lee Morgan",
      cast,
      productionYear: 2012,
      runtimeMinutes: 102,
    };
    const credits = {
      cast: cast.map((name) => ({ name })),
      crew: [{ name: evidence.director, job: "Director" }],
    };

    test.each([
      "https://www.cineman.ch/movie/2012/HiddenValley/",
      "https://www.yorck.de/filme/hidden-valley",
    ])(
      "only a verified film page can supply a second search: %s",
      async (filmPageUrl) => {
        const film = movie(32, "Hidden Valley", 2012);
        mockTmdb((url) => {
          if (url.pathname.endsWith("/search/movie"))
            return Response.json({
              results:
                url.searchParams.get("query")?.toLowerCase() === "hidden valley"
                  ? [film]
                  : [],
            });
          if (url.pathname.endsWith("/alternative_titles"))
            return Response.json({ titles: [] });
          return Response.json({ ...film, credits, runtime: 102 });
        });
        const matcher = new TmdbMovieMatcher();
        const input = { ...evidence, filmPageUrl };
        const result = await matcher.evaluate("Das Tal", input);
        expect(result.acceptedCandidate?.tmdbMovieId).toBe(32);
        expect(result.requestedTitle).toBe("Das Tal");
        for (const change of [
          { filmPageUrl: "https://www.yorck.de/kinos/hidden-valley" },
          { filmPageUrl: "https://www.cineman.ch/movie/2011/HiddenValley/" },
          { filmPageUrl: "https://other.example/filme/hidden-valley" },
          { runtimeMinutes: 104 },
          { cast: [...cast.slice(0, 4), cast[0]!] },
        ])
          expect(
            (await matcher.evaluate("Das Tal", { ...input, ...change }))
              .acceptedCandidate,
          ).toBeNull();
        for (const title of [
          "Das Tal II",
          "Das Tal - Eine Rückkehr",
          "Natascha Kampusch - 3096 Tage Gefangenschaft",
        ])
          expect(
            (await matcher.evaluate(title, input)).acceptedCandidate,
          ).toBeNull();
      },
    );

    test("a bilingual retry verifies both complete titles on one film", async () => {
      const film = movie(33, "Im Namen des...", 2012, "W imię...");
      mockTmdb((url) => {
        if (url.pathname.endsWith("/search/movie"))
          return Response.json({
            results: url.searchParams.get("query") === "W imie" ? [film] : [],
          });
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({ titles: [] });
        return Response.json({
          ...film,
          title: "In the Name of...",
          credits,
          runtime: 102,
        });
      });
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate("In the Name of - W imie", evidence))
          .acceptedCandidate?.tmdbMovieId,
      ).toBe(33);
      expect(
        (await matcher.evaluate("An unrelated film - W imie", evidence))
          .acceptedCandidate,
      ).toBeNull();
    });

    test("an article can differ only in a recorded composite title", async () => {
      const film = movie(34, "Das Licht der Illusion", 2012, "幻の光");
      mockTmdb((url) => {
        if (url.pathname.endsWith("/search/movie"))
          return Response.json({ results: [film] });
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({
            titles: [{ title: "Maboroshi - Licht der Illusion" }],
          });
        return Response.json({ ...film, credits, runtime: 102 });
      });
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate("Maboroshi - Das Licht der Illusion", evidence))
          .acceptedCandidate?.tmdbMovieId,
      ).toBe(34);
      expect(
        (await matcher.evaluate("Other - Das Licht der Illusion", evidence))
          .acceptedCandidate,
      ).toBeNull();
    });

    test("a Georgian spelling needs an alias and a dated premiere on the native ID", async () => {
      const film = {
        ...movie(35, "Dry Leaf", 2013, "ხმელი ფოთოლი"),
        original_language: "ka",
        genres: [],
        runtime: 102,
        credits,
      };
      let premiere = true;
      mockTmdb((url) =>
        Response.json(
          url.pathname.endsWith("/alternative_titles")
            ? { titles: [{ title: "Xmeli Potoli" }] }
            : {
                ...film,
                release_dates: {
                  results: [
                    {
                      iso_3166_1: "CH",
                      release_dates: [
                        { type: premiere ? 1 : 3, release_date: "2012-06-05" },
                      ],
                    },
                  ],
                },
              },
        ),
      );
      const input = { ...evidence, tmdbId: 35, originalTitle: "Khmeli potoli" };
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate(film.title, input)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(35);
      expect(
        (
          await matcher.evaluate(film.title, {
            ...input,
            originalTitle: "Khmeli other",
          })
        ).acceptedCandidate,
      ).toBeNull();
      premiere = false;
      expect(
        (await new TmdbMovieMatcher().evaluate(film.title, input))
          .acceptedCandidate,
      ).toBeNull();
    });

    test("a documented writer must also have a writing credit on the candidate", async () => {
      const film = movie(36, "La Clinique de l'amour!", 2012);
      const input = {
        ...evidence,
        director: "Artus de Penguern, Gábor Rassov",
        runtimeMinutes: 83,
      };
      let job = "Writer";
      mockTmdb((url) => {
        if (url.pathname.endsWith("/search/movie"))
          return Response.json({ results: [film] });
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({ titles: [] });
        return Response.json({
          ...film,
          runtime: 83,
          credits: {
            ...credits,
            crew: [
              { name: "Artus de Penguern", job: "Director" },
              { name: "Gábor Rassov", job },
            ],
          },
        });
      });
      expect(
        (await new TmdbMovieMatcher().evaluate(film.title, input))
          .acceptedCandidate?.tmdbMovieId,
      ).toBe(36);
      job = "Producer";
      expect(
        (await new TmdbMovieMatcher().evaluate(film.title, input))
          .acceptedCandidate,
      ).toBeNull();
    });
  });

  test.each([
    ["Pain and Gain", "Pain & Gain"],
    ["Amour et turbulences", "Amour & turbulences"],
    ["The Whale Rider", "Whale Rider"],
    ["Crocodile Dundee in L.A.", "Crocodile Dundee in Los Angeles"],
    ["Schindlers Liste (25 Years)", "Schindlers Liste"],
    [
      "Eiskönigin, die - Völlig Unverfroren",
      "Die Eiskönigin - Völlig Unverfroren",
    ],
    ["Gangs of Wasseypur I", "Gangs of Wasseypur - Teil 1"],
    [
      "The Company You Keep - die Aktre Grant",
      "The Company You Keep - Die Akte Grant",
    ],
  ])(
    "a catalogue variant of %s needs three distinct actors and the director",
    async (listing, title) => {
      const film = movie(91, title, 2012, title.split(" - ")[0]);
      const cast = ["Ada Stein", "Ren Wu", "Sofia Lima"];
      const evidence = {
        productionYear: 2012,
        runtimeMinutes: 101,
        director: "Lee Morgan",
        cast,
      };
      mockTmdb((url) => {
        if (url.pathname.endsWith("/search/movie")) {
          const query = url.searchParams.get("query")?.toLowerCase();
          return Response.json({
            results:
              query === title.toLowerCase() || query === "the company you keep"
                ? [film]
                : [],
          });
        }
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({ titles: [] });
        return Response.json({
          ...film,
          runtime: 101,
          credits: {
            crew: [{ name: evidence.director, job: "Director" }],
            cast: cast.map((name) => ({ name })),
          },
        });
      });
      const matcher = new TmdbMovieMatcher();
      const result = await matcher.evaluate(listing, evidence);
      expect(result.acceptedCandidate?.tmdbMovieId).toBe(film.id);
      expect(result.requestedTitle).toBe(listing);
      for (const change of [
        { director: "Another Person" },
        { cast: ["Ada Stein", "Ren Wu", "Ren Wu"] },
      ])
        expect(
          (await matcher.evaluate(listing, { ...evidence, ...change }))
            .acceptedCandidate,
        ).toBeNull();
    },
  );

  test.each([
    ["Gregory's 2 Girls", "Bill Forsyth (I)", "Bill Forsyth"],
    ["Rum Diary", "Bruce Robinson (I)", "Bruce Robinson"],
    [
      "Event Horizon",
      "Paul Anderson (III), Paul W.S. Anderson",
      "Paul W.S. Anderson",
    ],
    [
      "Kon-Tiki",
      "Joachim Roenning, Joachim Rønning, Espen Sandberg",
      "Joachim Rønning, Espen Sandberg",
    ],
  ])(
    "preserve every distinct director claim for %s",
    async (title, director, credited) => {
      const film = movie(91, title, 2012);
      const cast = ["Ada Stein", "Ren Wu", "Sofia Lima"];
      mockTmdb((url) => {
        if (url.pathname.endsWith("/search/movie"))
          return Response.json({ results: [film] });
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({ titles: [] });
        if (url.pathname.includes("/person/"))
          return Response.json({
            id: Number(url.pathname.split("/").at(-1)),
            also_known_as:
              credited === "Paul W.S. Anderson" ? ["Paul Anderson"] : [],
          });
        return Response.json({
          ...film,
          runtime: 110,
          credits: {
            crew: credited
              .split(", ")
              .map((name, i) => ({ id: i + 1, name, job: "Director" })),
            cast: cast.map((name) => ({ name })),
          },
        });
      });
      const matcher = new TmdbMovieMatcher();
      const evidence = { productionYear: 2012, director, cast };
      expect(
        (await matcher.evaluate(title, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(film.id);
      expect(
        (
          await matcher.evaluate(title, {
            ...evidence,
            director: `${director}, Other Person (II)`,
          })
        ).acceptedCandidate,
      ).toBeNull();
    },
  );

  test.each(["Out", "Transit Times"])(
    "verify the German release and cast before reconciling native metadata for %s",
    async (title) => {
      const short = movie(90, title, 2025);
      const film = movie(91, title, 2024);
      const cast = ["Ada Stein", "Ren Wu", "Sofia Lima"];
      const evidence = {
        tmdbId: title === "Out" ? short.id : film.id,
        originalTitle: title === "Out" ? title : `${title} – Înstrăinare`,
        director: "Lee Morgan",
        productionYear: 2024,
        runtimeMinutes: 91,
        catalogReleaseDate: "2025-03-27",
        cast,
      };
      mockTmdb((url) => {
        if (url.pathname.endsWith("/search/movie"))
          return Response.json({ results: [film] });
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({ titles: [] });
        if (url.pathname.includes("/person/"))
          return Response.json({ id: 5, also_known_as: [] });
        if (url.pathname.endsWith("/90"))
          return Response.json({
            ...short,
            genres: [],
            runtime: url.searchParams.has("language") ? 91 : 10,
            credits: {
              cast: [],
              crew: [{ id: 5, name: "Other Person", job: "Director" }],
            },
          });
        return Response.json({
          ...film,
          genres: [],
          runtime: title === "Out" ? 94 : 0,
          credits: {
            cast: cast.map((name) => ({ name })),
            crew: [{ name: evidence.director, job: "Director" }],
          },
          release_dates: {
            results: [
              {
                iso_3166_1: "DE",
                release_dates: [{ release_date: evidence.catalogReleaseDate }],
              },
            ],
          },
        });
      });
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate(title, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(film.id);
      for (const change of [
        { catalogReleaseDate: "2025-03-28" },
        { cast: ["Ada Stein", "Ren Wu", "Unknown Person"] },
        { originalTitle: `${title} – Part II` },
      ])
        expect(
          (await matcher.evaluate(title, { ...evidence, ...change }))
            .acceptedCandidate,
        ).toBeNull();
    },
  );

  test("a provider ID unknown to TMDB counts as no ID, but an outage still fails", async () => {
    const film = {
      ...movie(85, "Boy", 2024),
      runtime: 86,
      credits: { crew: [{ name: "Ada Stein", job: "Director" }] },
    };
    let status = 404;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/movie/1"))
        return new Response(null, { status });
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json(
        url.pathname.endsWith("/85") ? film : { results: [film] },
      );
    });
    const evidence = {
      tmdbId: 1,
      productionYear: 2024,
      director: "Ada Stein",
      runtimeMinutes: 86,
    };
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate("Boy", evidence)).acceptedCandidate?.tmdbMovieId,
    ).toBe(85);
    expect(
      (await matcher.evaluate("Boy", { ...evidence, director: "Ren Wu" }))
        .acceptedCandidate,
    ).toBeNull();
    status = 503;
    await expect(matcher.evaluate("Boy", evidence)).rejects.toThrow("503");
  });

  test("replace a disproven provider ID only with a unique, independently confirmed film", async () => {
    const stale = movie(84, "Unrelated", 1986);
    const film = movie(85, "Boy", 2024, "Glasskår");
    const cast = ["Ada Stein", "Ren Wu", "Sofia Lima"];
    const evidence = {
      tmdbId: stale.id,
      productionYear: 2024,
      originalTitle: film.original_title,
      runtimeMinutes: 86,
      director: "Søren Green",
      cast,
    };
    let missingCredits = false;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/search/movie"))
        return Response.json({ results: [film] });
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname.endsWith("/84"))
        return Response.json({
          ...stale,
          genres: [],
          credits: {
            cast: missingCredits ? [] : [{ name: "Other Actor" }],
            crew: [{ name: "Other Person", job: "Director" }],
          },
        });
      return Response.json({
        ...film,
        runtime: 87,
        credits: {
          cast: cast.slice(0, 2).map((name) => ({ name })),
          crew: [{ name: evidence.director, job: "Director" }],
        },
      });
    });
    const matcher = new TmdbMovieMatcher();
    const recovered = await matcher.evaluate("Boy", evidence);
    expect(recovered.acceptedCandidate?.tmdbMovieId).toBe(85);
    expect(recovered.retrievedIds).toContain(84);
    for (const change of [
      { runtimeMinutes: 85 },
      { cast: ["Ada Stein", "Unknown Actor", "Sofia Lima"] },
      { cast: ["Ada Stein", "Ren Wu", "Other Actor"] },
    ]) {
      expect(
        (await matcher.evaluate("Boy", { ...evidence, ...change }))
          .acceptedCandidate,
      ).toBeNull();
    }
    missingCredits = true;
    expect(
      (await new TmdbMovieMatcher().evaluate("Boy", evidence))
        .acceptedCandidate,
    ).toBeNull();
  });

  test("search can reconcile one date or duration discrepancy with distinct cast credits", async () => {
    const film = movie(8, "Northern Lights", 2014);
    const cast = ["Ada Stein", "Ren Wu", "Sofia Lima"];
    const director = "Lee Morgan";
    mockTmdb((url) => {
      if (url.pathname.endsWith("/search/movie")) {
        const year = url.searchParams.get("year");
        return Response.json({
          results: !year || year === "2014" ? [film] : [],
        });
      }
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json({
        ...film,
        runtime: 100,
        credits: {
          cast: [...cast, director].map((name) => ({ name })),
          crew: [
            { job: "Director", name: director },
            { job: "Co-Director", name: "Robin West" },
          ],
        },
      });
    });
    const evidence = {
      productionYear: 2014,
      runtimeMinutes: 100,
      director,
      cast,
    };
    const matcher = new TmdbMovieMatcher();
    const match = async (
      change: Partial<typeof evidence>,
      title = film.title,
    ) =>
      (await matcher.evaluate(title, { ...evidence, ...change }))
        .acceptedCandidate;
    for (const year of [2013, 2015]) {
      expect((await match({ productionYear: year }))?.tmdbMovieId).toBe(8);
      expect(
        await match({ productionYear: year, runtimeMinutes: 106 }),
      ).toBeNull();
      expect(
        await match({ productionYear: year }, `Northern Lights (${year})`),
      ).toBeNull();
    }
    expect(await match({ productionYear: 2012 })).toBeNull();
    expect((await match({ runtimeMinutes: 115 }))?.tmdbMovieId).toBe(8);
    expect(await match({ runtimeMinutes: 116 })).toBeNull();
    expect(
      await match({
        runtimeMinutes: 110,
        cast: ["Wu Ren", "Ren Wu", "Sofia Lima", director],
      }),
    ).toBeNull();
    expect(
      await match({ runtimeMinutes: 110, director: "Other Director" }),
    ).toBeNull();
    expect(
      (await match({ director: "Morgan Lee (IV), Robin West" }))?.tmdbMovieId,
    ).toBe(8);
    expect(await match({ director: "Robin West" })).toBeNull();
    expect(await match({ director: "Lee Morgan, Someone Else" })).toBeNull();
    expect(
      await match({ director: "Morgan Lee (IV)", runtimeMinutes: 110 }),
    ).toBeNull();
  });

  test("a localized subtitle needs matching cast, director and runtime", async () => {
    const film = movie(9, "The Crossing - Die Überfahrt", 2005, "The Crossing");
    const cast = ["Ada Stein", "Ren Wu", "Sofia Lima"];
    const evidence = {
      director: "Lee Morgan",
      cast,
      productionYear: 2005,
      runtimeMinutes: 92,
    };
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/search/movie")
          ? { results: [film] }
          : url.pathname.endsWith("/alternative_titles")
            ? { titles: [] }
            : {
                ...film,
                runtime: 92,
                credits: {
                  cast: cast.map((name) => ({ name })),
                  crew: [{ name: evidence.director, job: "Director" }],
                },
              },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    for (const title of ["Die Überfahrt", "Die Überfahrt - The Crossing"]) {
      expect(
        (await matcher.evaluate(title, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(9);
      expect(
        (await matcher.evaluate(title, { ...evidence, cast: cast.slice(1) }))
          .acceptedCandidate,
      ).toBeNull();
      expect(
        (await matcher.evaluate(title, { ...evidence, runtimeMinutes: 103 }))
          .acceptedCandidate,
      ).toBeNull();
    }
    expect(
      (await matcher.evaluate("Die Überfahrt 2", evidence)).acceptedCandidate,
    ).toBeNull();
  });

  test.each([
    ["Kinder-Kino", "Kinderkino"],
    ["Thanks for Everything!", "Thanks for Everything! Julie Newmar"],
  ])(
    "native spelling of %s needs a corroborated release",
    async (listing, title) => {
      const film = movie(11, title, 2024);
      const evidence = {
        tmdbId: 11,
        originalTitle: listing,
        productionYear: 2024,
        catalogReleaseDate: "2024-06-01",
        runtimeMinutes: 60,
        cast: ["Ann Meyer", "Lu Wang", "Lin Grey"],
        director: "Ana Cruz",
        writers: ["Jo Weiss"],
      };
      mockTmdb((url) =>
        Response.json(
          url.pathname.endsWith("/alternative_titles")
            ? { titles: [] }
            : {
                ...film,
                genres: [],
                runtime: 60,
                credits: {
                  cast: evidence.cast.map((name) => ({ name })),
                  crew: [
                    { job: "Director", name: evidence.director },
                    { job: "Writer", name: "Jo Weiss" },
                  ],
                },
                release_dates: {
                  results: [
                    {
                      iso_3166_1: "DE",
                      release_dates: [
                        { release_date: evidence.catalogReleaseDate, type: 3 },
                      ],
                    },
                  ],
                },
              },
        ),
      );
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate(listing, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(11);
      if (listing.endsWith("!"))
        expect(
          (await matcher.evaluate(listing, { ...evidence, writers: [] }))
            .acceptedCandidate,
        ).toBeNull();
      for (const change of [
        { catalogReleaseDate: "2024-06-02" },
        { runtimeMinutes: 63 },
      ])
        expect(
          (await matcher.evaluate(listing, { ...evidence, ...change }))
            .acceptedCandidate,
        ).toBeNull();
    },
  );

  test("cast and writing credits can resolve one conflict, never a second one", async () => {
    const film = movie(7, "The Crossing", 1999, "La traversée");
    const director = "Alex Meyer";
    const cast = ["Ada Klein", "Ben Weiss", "Charlotte Jung"];
    const writers = [director, "Dana Berg"];
    const catalogReleaseDate = "2002-12-21";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : {
              ...film,
              genres: [],
              runtime: 100,
              credits: {
                cast: cast.map((name) => ({ name })),
                crew: [
                  { job: "Director", name: director },
                  ...writers.map((name) => ({ job: "Screenplay", name })),
                ],
              },
              release_dates: {
                results: [
                  {
                    iso_3166_1: "DE",
                    release_dates: [
                      { type: 6, release_date: catalogReleaseDate },
                    ],
                  },
                ],
              },
            },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const base = {
      tmdbId: 7,
      productionYear: 1999,
      originalTitle: film.original_title,
      director,
      runtimeMinutes: 115,
    };
    const match = async (
      change: Partial<
        typeof base & {
          cast: string[];
          writers: string[];
          catalogReleaseDate: string;
        }
      >,
    ) =>
      (await matcher.evaluate(film.title, { ...base, ...change }))
        .acceptedCandidate;
    expect((await match({ cast }))?.tmdbMovieId).toBe(7);
    expect(await match({ cast: [cast[0]!, cast[0]!, cast[1]!] })).toBeNull();
    expect(await match({ cast, runtimeMinutes: 116 })).toBeNull();
    expect(await match({ cast, director: "Someone else" })).toBeNull();
    expect((await match({ writers, catalogReleaseDate }))?.tmdbMovieId).toBe(7);
    expect(await match({ writers: [director], catalogReleaseDate })).toBeNull();
    expect(
      await match({ writers, catalogReleaseDate: "2002-12-20" }),
    ).toBeNull();
    const revival = {
      cast: cast.slice(0, 2),
      writers,
      catalogReleaseDate,
      productionYear: 2026,
      runtimeMinutes: 100,
    };
    expect((await match(revival))?.tmdbMovieId).toBe(7);
    expect(await match({ ...revival, cast: cast.slice(0, 1) })).toBeNull();
    expect(await match({ ...revival, runtimeMinutes: 101 })).toBeNull();
    expect(
      await match({ ...revival, catalogReleaseDate: "2002-12-22" }),
    ).toBeNull();
  });

  test("a published co-director credit still requires the same official trailer and complete names", async () => {
    const film = movie(7, "Pappa ante Portas", 1991);
    mockTmdb((url) =>
      Response.json(
        url.pathname.includes("/search/")
          ? { results: [film] }
          : url.pathname.endsWith("/alternative_titles")
            ? { titles: [] }
            : {
                ...film,
                runtime: 84,
                credits: { crew: [{ job: "Director", name: "Loriot" }] },
                translations: { translations: [{ data: { runtime: 89 } }] },
                videos: {
                  results: [
                    {
                      key: "msVuas9XxfQ",
                      type: "Trailer",
                      site: "YouTube",
                      official: true,
                    },
                  ],
                },
              },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const match = async (name: string, trailer: string) =>
      (
        await matcher.evaluate(film.title, {
          originalTitle: film.title,
          runtimeMinutes: 89,
          director: `Vicco von Bülow, ${name}(co-director)`,
          youtubeTrailerIds: [trailer],
        })
      ).acceptedCandidate;
    expect(
      (await match("Renate Westphal-Lorenz", "msVuas9XxfQ"))?.tmdbMovieId,
    ).toBe(7);
    expect(await match("Someone Else", "msVuas9XxfQ")).toBeNull();
    expect(await match("Renate Westphal-Lorenz", "xxxxxxxxxxx")).toBeNull();
  });

  test("a ballet title and creative team cannot identify a different performance", async () => {
    let date = "2026-03-21";
    let company = "Staatsballett Berlin";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : {
              ...movie(
                7,
                "Nureyev - A ballet by Kirill Serebrennikov and Yuri Possokhov",
                2026,
                "Noureev Ballet",
              ),
              release_date: date,
              genres: [],
              runtime: 123,
              credits: {
                cast: [{ name: company }],
                crew: [
                  { job: "Director", name: "Myriam Hoyer" },
                  { job: "Choreographer", name: "Yuri Possokhov" },
                ],
              },
            },
      ),
    );
    const match = async () =>
      (
        await new TmdbMovieMatcher().evaluate("Nurejew", {
          tmdbId: 7,
          productionYear: 2026,
          originalTitle: "Nureyev",
          runtimeMinutes: 122,
          director:
            "Myriam Hoyer, Kirill Serebrennikov, Yuri Possokhov, Ilya Demutsky",
        })
      ).acceptedCandidate;
    expect((await match())?.tmdbMovieId).toBe(7);
    date = "2026-03-22";
    expect(await match()).toBeNull();
    date = "2026-03-21";
    company = "Different company";
    expect(await match()).toBeNull();
  });

  test("the feature adaptation cannot replace the installation even with its native ID and premiere", async () => {
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : {
              ...movie(7, "Euphoria", 2027),
              genres: [],
              runtime: 91,
              credits: {
                crew: [{ job: "Director", name: "Julian Rosefeldt" }],
              },
              release_dates: {
                results: [
                  {
                    iso_3166_1: "DE",
                    release_dates: [{ type: 1, release_date: "2022-08-25" }],
                  },
                ],
              },
            },
      ),
    );
    const result = await new TmdbMovieMatcher().evaluate("Euphoria", {
      tmdbId: 7,
      originalTitle: "Euphoria",
      director: "Julian Rosefeldt",
      productionYear: 2022,
      runtimeMinutes: 115,
    });
    expect(result.acceptedCandidate).toBeNull();
  });

  test("a distributor subtitle needs the published identity and a matching premiere", async () => {
    const originalTitle = "Über Unterbiberger";
    const director = "Matthias Ditscherlein";
    let premiere = "2025-10-21";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : {
              ...movie(7, originalTitle, 2026),
              genres: [],
              runtime: 92,
              credits: { crew: [{ job: "Director", name: director }] },
              release_dates: {
                results: [
                  {
                    iso_3166_1: "DE",
                    release_dates: [{ type: 1, release_date: premiere }],
                  },
                ],
              },
            },
      ),
    );
    const match = async (subtitle: string) =>
      (
        await new TmdbMovieMatcher().evaluate(
          `${originalTitle} - ${subtitle}`,
          {
            tmdbId: 7,
            originalTitle,
            director,
            productionYear: 2026,
            runtimeMinutes: 92,
          },
        )
      ).acceptedCandidate;
    expect((await match("Vom Woid in die Welt"))?.tmdbMovieId).toBe(7);
    expect(await match("Die Fortsetzung")).toBeNull();
    premiere = "2024-10-21";
    expect(await match("Vom Woid in die Welt")).toBeNull();
  });

  test("a native film's first German opening can explain its catalog year only with full evidence", async () => {
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      return Response.json({
        ...movie(988361, "Hirten", 2024, "Bergers"),
        genres: [],
        runtime: 114,
        credits: { crew: [{ job: "Director", name: "Sophie Deraspe" }] },
        release_dates: {
          results: [
            {
              iso_3166_1: "FR",
              release_dates: [{ type: 3, release_date: "2025-04-01" }],
            },
            {
              iso_3166_1: "DE",
              release_dates: [
                { type: 3, release_date: "2030-02-04" },
                { type: 1, release_date: "2025-04-01" },
                { type: 3, release_date: "2026-09-10" },
              ],
            },
          ],
        },
      });
    });
    const matcher = new TmdbMovieMatcher();
    const evidence = {
      tmdbId: 988361,
      originalTitle: "Bergers",
      productionYear: 2026,
      director: "Sophie Deraspe",
      runtimeMinutes: 113,
    };
    expect(
      (await matcher.evaluate("Hirten", evidence)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(988361);
    for (const change of [
      { productionYear: 2030 },
      { director: undefined },
      { director: "Mark Michel" },
      { runtimeMinutes: 120 },
      { originalTitle: undefined },
      { germanTheatricalReleaseDate: "2026-12-01" },
    ]) {
      expect(
        (await matcher.evaluate("Hirten", { ...evidence, ...change }))
          .acceptedCandidate,
      ).toBeNull();
    }
    expect(
      (await matcher.evaluate("Hirten (2026)", evidence)).acceptedCandidate,
    ).toBeNull();
  });

  test("native TMDB IDs select a candidate without bypassing identity evidence or reusing another ID's cache", async () => {
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      const id = Number(url.pathname.split("/").at(-1));
      return Response.json({
        ...movie(id, "Signal", id === 95 ? 2007 : 2014),
        runtime: id === 97 ? 130 : 100,
        genres: [],
        credits: {
          crew: [{ name: "The Director", job: "Director" }],
          cast: [],
        },
      });
    });
    const matcher = new TmdbMovieMatcher();
    const evidence = {
      productionYear: 2007,
      director: "The Director",
      runtimeMinutes: 100,
    };
    expect(
      (await matcher.evaluate("Signal", { ...evidence, tmdbId: 95 }))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(95);
    expect(
      (await matcher.evaluate("Signal", { ...evidence, tmdbId: 96 }))
        .acceptedCandidate,
    ).toBeNull();
    expect(
      (await matcher.evaluate("Signal", { tmdbId: 97, runtimeMinutes: 100 }))
        .acceptedCandidate,
    ).toBeNull();
    expect(
      (
        await matcher.evaluate("Signal", {
          tmdbId: 95,
          director: "Another Director",
        })
      ).acceptedCandidate,
    ).toBeNull();
    // Explicit IDs do not reveal unnamed Sneaks or turn programmes into one film.
    expect(
      (await matcher.evaluate("Sneak Preview", { tmdbId: 95 }))
        .acceptedCandidate,
    ).toBeNull();
  });

  test.each([
    ["Alien: Covenant", movie(348, "Alien", 1979)],
    ["Halloween: Resurrection", movie(948, "Halloween", 1978)],
  ] as const)(
    "does not accept an unsubtitled original for a named installment: %s",
    async (title, wrong) => {
      expect((await evaluate(title, [wrong])).acceptedCandidate).toBeNull();
    },
  );

  test("original-title evidence cannot erase a raw-title installment", async () => {
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : { results: [movie(438631, "Dune", 2021)] },
      ),
    );
    const result = await new TmdbMovieMatcher().evaluate("Dune: Part Two", {
      originalTitle: "Dune",
    });
    expect(result.acceptedCandidate).toBeNull();
    expect(result.rejectedCandidates).toEqual([
      expect.objectContaining({ tmdbMovieId: 438631, titleConflict: true }),
    ]);
  });

  test("matches an original-language title without requiring a lexical translation", async () => {
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : { results: [movie(670, "Oldboy", 2003, "올드보이")] },
      ),
    );
    expect(
      (
        await new TmdbMovieMatcher().evaluate("Unlisted German translation", {
          originalTitle: "올드보이",
          productionYear: 2003,
        })
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(670);
  });

  test("a short runtime discrepancy needs an official trailer and distinct cast or directing credits", async () => {
    const film = movie(7, "Verzaubert", 2026, "Enchanted");
    const cast = ["Lee Morgan", "Ada Stein", "Ren Wu"];
    const director = "Robin West, Sam Ellis";
    const key = "3v0Ey26TOJs";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : url.pathname.startsWith("/3/movie/")
            ? {
                ...film,
                runtime: 103,
                credits: {
                  cast: cast.map((name) => ({ name })),
                  crew: [
                    { job: "Director", name: "Robin West" },
                    { job: "Co-Director", name: "Sam Ellis" },
                  ],
                },
                videos: {
                  results: [
                    { site: "YouTube", type: "Trailer", official: true, key },
                  ],
                },
              }
            : { results: [film] },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const evidence = { runtimeMinutes: 109, youtubeTrailerIds: [key], cast };
    const pair = cast.slice(0, 2);
    expect(
      (await matcher.evaluate(film.title, evidence)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(7);
    expect(
      (
        await matcher.evaluate(film.title, {
          ...evidence,
          director,
          cast: pair,
        })
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(7);
    for (const change of [
      { director: "Sam Ellis" },
      { cast: [...pair, "Ada Stein"] },
      { youtubeTrailerIds: [] },
      { runtimeMinutes: 114 },
      { originalTitle: "Another" },
    ])
      expect(
        (await matcher.evaluate(film.title, { ...evidence, ...change }))
          .acceptedCandidate,
      ).toBeNull();
  });

  test("an official trailer resolves conflicting runtime only with complete titles and a known matching director", async () => {
    let official = true;
    let type = "Trailer";
    let site = "YouTube";
    let knownDirector = true;
    let ambiguous = false;
    let unavailable = false;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (/^\/3\/movie\/\d+$/.test(url.pathname)) {
        if (unavailable && url.searchParams.get("language") === "de-DE")
          return new Response("Unavailable", { status: 503 });
        return Response.json({
          runtime: 129,
          credits: {
            crew: knownDirector
              ? [{ job: "Director", name: "Alejandro G. Iñárritu" }]
              : [],
          },
          videos: {
            results:
              url.searchParams.get("language") === "de-DE"
                ? [{ key: "qU-7KUMw-tk", site, type, official }]
                : [],
          },
        });
      }
      return Response.json({
        results: [
          movie(1248832, "Digger", 2026),
          ...(ambiguous ? [movie(1248833, "Digger", 2026)] : []),
        ],
      });
    });
    const evidence = {
      originalTitle: "Digger",
      director: "Alejandro G. Iñárritu",
      runtimeMinutes: 106,
      youtubeTrailerIds: ["qU-7KUMw-tk"],
    };
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate("Digger", evidence)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(1248832);
    for (const conflicting of [
      { ...evidence, youtubeTrailerIds: undefined },
      { ...evidence, youtubeTrailerIds: ["OHGIHaDxYy8"] },
      { ...evidence, originalTitle: undefined },
      { ...evidence, originalTitle: "Another film" },
      { ...evidence, director: undefined },
      { ...evidence, director: "Georgis Grigorakis" },
      { ...evidence, director: "Alejandro G. Iñárritu / Another Director" },
      { ...evidence, productionYear: 2025 },
    ]) {
      expect(
        (await matcher.evaluate("Digger", conflicting)).acceptedCandidate,
      ).toBeNull();
    }
    expect(
      (await matcher.evaluate("Digger 2", evidence)).acceptedCandidate,
    ).toBeNull();
    expect(
      (await matcher.evaluate("Digger: Another film", evidence))
        .acceptedCandidate,
    ).toBeNull();
    official = false;
    expect(
      (await new TmdbMovieMatcher().evaluate("Digger", evidence))
        .acceptedCandidate,
    ).toBeNull();
    official = true;
    type = "Clip";
    expect(
      (await new TmdbMovieMatcher().evaluate("Digger", evidence))
        .acceptedCandidate,
    ).toBeNull();
    type = "Trailer";
    site = "Vimeo";
    expect(
      (await new TmdbMovieMatcher().evaluate("Digger", evidence))
        .acceptedCandidate,
    ).toBeNull();
    site = "YouTube";
    knownDirector = false;
    expect(
      (await new TmdbMovieMatcher().evaluate("Digger", evidence))
        .acceptedCandidate,
    ).toBeNull();
    knownDirector = true;
    ambiguous = true;
    expect(
      (await new TmdbMovieMatcher().evaluate("Digger", evidence))
        .decisionReason,
    ).toBe("ambiguous");
    ambiguous = false;
    unavailable = true;
    await expect(
      new TmdbMovieMatcher().evaluate("Digger", evidence),
    ).rejects.toThrow("TMDB identity details failed (503)");
  }, 30_000);

  test.each([false, true])(
    "retains regional official trailer corroboration with native ID: %s",
    async (native) => {
      const title = "Emil und die Detektive";
      const candidate = movie(1426805, title, 2026);
      let official = true;
      mockTmdb((url) => {
        if (url.pathname.endsWith("/alternative_titles"))
          return Response.json({ titles: [] });
        if (url.pathname.startsWith("/3/movie/"))
          return Response.json({
            ...candidate,
            genres: [],
            runtime: url.searchParams.get("language") === "de-DE" ? 100 : 101,
            credits: { crew: [{ job: "Director", name: "David Dietl" }] },
            videos: {
              results:
                url.searchParams.get("language") === "de-DE" &&
                url.searchParams
                  .get("append_to_response")
                  ?.split(",")
                  .includes("videos")
                  ? [
                      {
                        key: "HCnFyyvkM5s",
                        site: "YouTube",
                        type: "Trailer",
                        official,
                      },
                    ]
                  : [],
            },
          });
        return Response.json({ results: [candidate] });
      });
      const evidence = {
        ...(native ? { tmdbId: candidate.id } : {}),
        originalTitle: title,
        director: "David Dietl",
        runtimeMinutes: 110,
        youtubeTrailerIds: ["HCnFyyvkM5s"],
      };
      const matcher = new TmdbMovieMatcher();
      expect(
        (await matcher.evaluate(title, evidence)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(candidate.id);
      expect(
        (await matcher.evaluate(title, { ...evidence, youtubeTrailerIds: [] }))
          .acceptedCandidate,
      ).toBeNull();
      official = false;
      expect(
        (await new TmdbMovieMatcher().evaluate(title, evidence))
          .acceptedCandidate,
      ).toBeNull();
    },
  );

  test("a shared official trailer corroborates a working original title only with complete known identity", async () => {
    const title = "PAW Patrol: Der Dino Film";
    let regionalOnly = false;
    let official = true;
    let videoType = "Teaser";
    let videoSite = "YouTube";
    let knownDirector = true;
    let ambiguous = false;
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : url.pathname.startsWith("/3/movie/")
            ? {
                runtime: 88,
                credits: {
                  crew: knownDirector
                    ? [{ job: "Director", name: "Cal Brunker" }]
                    : [],
                },
                videos: {
                  results:
                    regionalOnly && url.searchParams.get("language") !== "de-DE"
                      ? []
                      : [
                          {
                            site: videoSite,
                            key: "aHw4PuLCUIc",
                            type: videoType,
                            official,
                          },
                        ],
                },
              }
            : {
                results: [
                  movie(1185806, title, 2026, "PAW Patrol: The Dino Movie"),
                  ...(ambiguous
                    ? [
                        movie(
                          1185807,
                          title,
                          2026,
                          "PAW Patrol: The Dino Movie",
                        ),
                      ]
                    : []),
                ],
              },
      ),
    );
    const evidence = {
      originalTitle: "Paw Patrol 3",
      productionYear: 2026,
      director: "Cal Brunker",
      runtimeMinutes: 88,
      youtubeTrailerIds: ["aHw4PuLCUIc"],
    };
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate?.tmdbMovieId,
    ).toBe(1185806);
    regionalOnly = true;
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(1185806);
    regionalOnly = false;
    for (const conflicting of [
      { ...evidence, youtubeTrailerIds: ["OHGIHaDxYy8"] },
      { ...evidence, director: "Different Director" },
      { ...evidence, director: "/" },
      { ...evidence, director: undefined },
      { ...evidence, productionYear: 2025 },
      { ...evidence, runtimeMinutes: 100 },
    ])
      expect(
        (await matcher.evaluate(title, conflicting)).acceptedCandidate,
      ).toBeNull();
    expect(
      (await matcher.evaluate("PAW Patrol: Der Kinofilm", evidence))
        .acceptedCandidate,
    ).toBeNull();
    official = false;
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence))
        .acceptedCandidate,
    ).toBeNull();
    official = true;
    videoType = "Clip";
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence))
        .acceptedCandidate,
    ).toBeNull();
    videoType = "Teaser";
    videoSite = "Vimeo";
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence))
        .acceptedCandidate,
    ).toBeNull();
    videoSite = "YouTube";
    knownDirector = false;
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence))
        .acceptedCandidate,
    ).toBeNull();
    knownDirector = true;
    ambiguous = true;
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence)).decisionReason,
    ).toBe("ambiguous");
  }, 30_000);

  test("corroborates a shortened numbered original title only with a full listing title and official alias", async () => {
    const title = "Morgen, Findus wird's was geben";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? {
              titles: [{ title: "Pettson and Findus 3: Pettson's Promise" }],
            }
          : url.pathname === "/3/movie/39702"
            ? { runtime: 74 }
            : {
                results: [
                  movie(
                    39702,
                    "Morgen, Findus, wird's was geben",
                    2005,
                    "Pettson & Findus - Tomtemaskinen",
                  ),
                ],
              },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const evidence = {
      originalTitle: "PETTSON AND FINDUS III",
      runtimeMinutes: 77,
    };
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate?.tmdbMovieId,
    ).toBe(39702);
    for (const originalTitle of [
      "Pettson and Findus II",
      "Pettson and Findus",
    ]) {
      expect(
        (await matcher.evaluate(title, { ...evidence, originalTitle }))
          .acceptedCandidate,
      ).toBeNull();
    }
    expect(
      (await matcher.evaluate("Unlisted translation", evidence))
        .acceptedCandidate,
    ).toBeNull();
  });

  test("a presentation suffix requires the full film title and an official trailer", async () => {
    const film = movie(7, "Horizon: The Return", 2026);
    const director = "Lee Morgan";
    const key = "4nHEbnIUEHg";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : url.pathname.startsWith("/3/movie/")
            ? {
                ...film,
                runtime: 120,
                credits: { crew: [{ job: "Director", name: director }] },
                videos: {
                  results: [
                    { site: "YouTube", type: "Trailer", official: true, key },
                  ],
                },
              }
            : {
                results:
                  url.searchParams.get("query") === film.title ? [film] : [],
              },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const title = `${film.title} - Infinity Vision`;
    const evidence = {
      director,
      originalTitle: title,
      runtimeMinutes: 120,
      youtubeTrailerIds: [key],
    };
    const result = await matcher.evaluate(title, evidence);
    expect(result.requestedTitle).toBe(title);
    expect(result.acceptedCandidate?.tmdbMovieId).toBe(7);
    expect(
      (
        await matcher.evaluate(title, {
          ...evidence,
          youtubeTrailerIds: ["01234567890"],
        })
      ).acceptedCandidate,
    ).toBeNull();
    expect(
      (
        await matcher.evaluate(
          "Horizon: Another Film - Infinity Vision",
          evidence,
        )
      ).acceptedCandidate,
    ).toBeNull();
  });

  test("tour broadcasts keep the city and New Year's Eve concerts keep the year", async () => {
    const tour = movie(1, "World Tour 2026 in Jakarta", 2026);
    const concert = movie(2, "Orchester: Silvesterkonzert 2026", 2026);
    expect(
      (await evaluate(`${tour.title}: Live Viewing`, [tour])).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(1);
    expect(
      (await evaluate("World Tour 2026 in Seoul: Live Viewing", [tour]))
        .acceptedCandidate,
    ).toBeNull();
    expect(
      (await evaluate(`${concert.title}/27`, [concert])).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(2);
    expect(
      (await evaluate("Orchester: Silvesterkonzert 2025/26", [concert]))
        .acceptedCandidate,
    ).toBeNull();
  });

  test("numbered films need an exact opening and close runtime without a literal original title", async () => {
    const film = movie(1, "Vögel 3 - Der Film", 2026, "The Birds Movie 3");
    const date = "2026-12-23";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : url.pathname.startsWith("/3/movie/")
            ? {
                ...film,
                runtime: 96,
                release_dates: {
                  results: [
                    {
                      iso_3166_1: "DE",
                      release_dates: [
                        { type: 3, release_date: date },
                        { type: 3, release_date: "2027-01-02" },
                      ],
                    },
                  ],
                },
              }
            : { results: url.searchParams.has("year") ? [] : [film] },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const evidence = {
      productionYear: 2027,
      catalogReleaseDate: date,
      runtimeMinutes: 98,
    };
    for (const originalTitle of [undefined, "The Birds Movie III"]) {
      const input = { ...evidence, originalTitle };
      expect(
        (await matcher.evaluate(film.title, input)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(1);
      for (const change of [
        { runtimeMinutes: 99 },
        { catalogReleaseDate: "2027-01-02" },
        { originalTitle: "The Birds Movie II" },
      ])
        expect(
          (await matcher.evaluate(film.title, { ...input, ...change }))
            .acceptedCandidate,
        ).toBeNull();
    }
  });

  test("a catalog date must match the German theatrical opening to corroborate an adjacent year", async () => {
    const title = "Rafadan Tayfa: Gordion";
    const film = movie(1234054, title, 2026);
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname.startsWith("/3/movie/"))
        return Response.json({
          ...film,
          runtime: url.searchParams.has("language") ? 90 : 0,
          release_dates: {
            results: [
              {
                iso_3166_1: "DE",
                release_dates: [
                  { type: 3, release_date: "2026-12-24T00:00:00Z" },
                ],
              },
            ],
          },
        });
      return Response.json({
        results: url.searchParams.has("year") ? [] : [film],
      });
    });
    const evidence = {
      productionYear: 2025,
      originalTitle: title,
      runtimeMinutes: 90,
      catalogReleaseDate: "2026-12-24",
    };
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate?.tmdbMovieId,
    ).toBe(film.id);
    for (const change of [
      { catalogReleaseDate: "2026-12-25" },
      { productionYear: 2024 },
      { runtimeMinutes: 101 },
      { originalTitle: "Other" },
    ])
      expect(
        (await matcher.evaluate(title, { ...evidence, ...change }))
          .acceptedCandidate,
      ).toBeNull();
    expect(
      (await matcher.evaluate(`${title} (2025)`, evidence)).acceptedCandidate,
    ).toBeNull();
  });

  test("a numbered working title needs a recorded franchise alias and the complete subtitle", async () => {
    const film = movie(1260649, "Jumanji: Open World", 2026);
    const cast = ["Dwayne Johnson", "Kevin Hart", "Jack Black"];
    const director = "Jake Kasdan";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [{ title: "Jumanji 3" }] }
          : url.pathname.startsWith("/3/movie/")
            ? {
                ...film,
                runtime: 121,
                credits: {
                  crew: [{ job: "Director", name: director }],
                  cast: cast.map((name) => ({ name })),
                },
              }
            : { results: [film] },
      ),
    );
    const evidence = {
      productionYear: 2026,
      runtimeMinutes: 121,
      cast,
      director,
      originalTitle: "Jumanji 3: Open World",
    };
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate(film.title, evidence)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(film.id);
    for (const originalTitle of [
      "Jumanji 4: Open World",
      "Jumanji 3: Next Level",
    ])
      expect(
        (await matcher.evaluate(film.title, { ...evidence, originalTitle }))
          .acceptedCandidate,
      ).toBeNull();
  });

  test("a regional official teaser can corroborate incomplete directing credits, not a different director", async () => {
    const film = movie(1619903, "Das Neinhorn", 2027);
    const title = "Das NEINhorn - Der Film!";
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [{ title }] }
          : url.pathname.startsWith("/3/movie/")
            ? {
                ...film,
                runtime: 0,
                credits: {
                  crew: [{ job: "Director", name: "Marc-Uwe Kling" }],
                },
                videos: {
                  results: url.searchParams.has("language")
                    ? [
                        {
                          site: "YouTube",
                          official: true,
                          key: "ulg-J5uv_lo",
                          type: "Teaser",
                        },
                      ]
                    : [],
                },
              }
            : { results: [film] },
      ),
    );
    const evidence = {
      productionYear: 2027,
      runtimeMinutes: 100,
      director: "Marc-Uwe Kling, Johannes Weiland",
      youtubeTrailerIds: ["ulg-J5uv_lo"],
    };
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate?.tmdbMovieId,
    ).toBe(film.id);
    const team = {
      director: "Marc-Uwe Kling / Michael Sieber / Johannes Weiland",
      runtimeMinutes: 72,
    };
    expect(
      (await matcher.evaluate(film.title, team)).acceptedCandidate?.tmdbMovieId,
    ).toBe(film.id);
    for (const change of [
      { director: "Marc-Uwe Kling, Another" },
      { runtimeMinutes: 105 },
      { germanTheatricalReleaseDate: "2027-01-02" },
    ])
      expect(
        (await matcher.evaluate(film.title, { ...team, ...change }))
          .acceptedCandidate,
      ).toBeNull();
    for (const change of [
      { director: "Other, Another" },
      { youtubeTrailerIds: ["01234567890"] },
    ])
      expect(
        (await matcher.evaluate(title, { ...evidence, ...change }))
          .acceptedCandidate,
      ).toBeNull();
  });

  test("corroborates a production year with the first recorded release, not a later rerelease", async () => {
    let releaseYears = [2025, 2026];
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname === "/3/movie/1518731")
        return Response.json({
          runtime: 121,
          release_dates: {
            results: [
              {
                iso_3166_1: "IT",
                release_dates: releaseYears.map((year) => ({
                  release_date: `${year}-08-27T00:00:00.000Z`,
                })),
              },
            ],
          },
        });
      return Response.json({
        results:
          url.searchParams.get("year") === "2025"
            ? [
                movie(1518731, "Bearcave", 2026),
                movie(1175262, "Bearcave", 2023),
              ]
            : [],
      });
    });
    const evidence = { productionYear: 2025, runtimeMinutes: 121 };
    expect(
      (await new TmdbMovieMatcher().evaluate("Bearcave (OmU)", evidence))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(1518731);
    expect(
      (
        await new TmdbMovieMatcher().evaluate("Bearcave (OmU)", {
          ...evidence,
          runtimeMinutes: 127,
        })
      ).acceptedCandidate,
    ).toBeNull();
    expect(
      (await new TmdbMovieMatcher().evaluate("Bearcave (2025)", evidence))
        .acceptedCandidate,
    ).toBeNull();
    for (const years of [[2024, 2025, 2026], [2026], []]) {
      releaseYears = years;
      expect(
        (await new TmdbMovieMatcher().evaluate("Bearcave (OmU)", evidence))
          .acceptedCandidate,
      ).toBeNull();
    }
  });

  test("uses provider evidence and does not reuse another version's cached decision", async () => {
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname === "/3/movie/670")
        return Response.json({
          runtime: 120,
          credits: { crew: [{ job: "Director", name: "Park Chan-wook" }] },
        });
      if (url.pathname === "/3/movie/87516")
        return Response.json({
          runtime: 104,
          credits: { crew: [{ job: "Director", name: "Spike Lee" }] },
        });
      return Response.json({
        results: [movie(670, "Oldboy", 2003), movie(87516, "Oldboy", 2013)],
      });
    });
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate("Oldboy", { productionYear: 2003 }))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(670);
    expect(
      (await matcher.evaluate("Oldboy", { productionYear: 2013 }))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(87516);
    expect(
      (
        await matcher.evaluate("Oldboy", {
          director: "Spike Lee",
          runtimeMinutes: 104,
        })
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(87516);
    expect(
      (
        await matcher.evaluate("Oldboy", {
          director: "Spike Lee",
          runtimeMinutes: 120,
        })
      ).acceptedCandidate,
    ).toBeNull();
    expect(
      (await matcher.evaluate("Oldboy (2003)", { productionYear: 2013 }))
        .acceptedCandidate,
    ).toBeNull();
  });

  test("official aliases cannot bypass director or runtime evidence", async () => {
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [{ title: "Official Alias" }] });
      if (url.pathname === "/3/movie/4000")
        return Response.json({
          runtime: 120,
          credits: { crew: [{ job: "Director", name: "Park Chan-wook" }] },
        });
      return Response.json({
        results: [movie(4000, "Translated Title", 2003, "원본")],
      });
    });
    const matcher = new TmdbMovieMatcher();
    expect(
      (
        await matcher.evaluate("Unlisted cinema title", {
          originalTitle: "Official Alias",
          runtimeMinutes: 125,
          director: "Park Chan-wook",
        })
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(4000);
    expect(
      (
        await matcher.evaluate("Unlisted cinema title", {
          originalTitle: "Official Alias",
          runtimeMinutes: 126,
          director: "Park Chan-wook",
        })
      ).acceptedCandidate,
    ).toBeNull();
    expect(
      (
        await matcher.evaluate("Unlisted cinema title", {
          originalTitle: "Official Alias",
          runtimeMinutes: 120,
          director: "Spike Lee",
        })
      ).acceptedCandidate,
    ).toBeNull();
  });

  test("matches combined director credits and retains rejected candidate evidence", async () => {
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname === "/3/movie/4000")
        return Response.json({
          runtime: 117,
          credits: {
            crew: [
              { job: "Director", name: "Joel Coen" },
              { job: "Director", name: "Ethan Coen" },
            ],
          },
        });
      return Response.json({ results: [movie(4000, "Coen Film", 1998)] });
    });
    const matcher = new TmdbMovieMatcher();
    expect(
      (
        await matcher.evaluate("Coen Film", {
          director: "Joel Coen / Ethan Coen",
          runtimeMinutes: 117,
        })
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(4000);
    const rejected = await matcher.evaluate("Coen Film", {
      director: "Joel Coen / Spike Lee",
      runtimeMinutes: 130,
    });
    expect(rejected.acceptedCandidate).toBeNull();
    expect(rejected.decisionReason).toBe("identity-evidence-conflict");
    expect(rejected.candidates).toEqual([
      expect.objectContaining({ tmdbMovieId: 4000, title: "Coen Film" }),
    ]);
    expect(rejected.rejectedCandidates).toEqual([
      {
        tmdbMovieId: 4000,
        directorConflict: true,
        runtimeConflict: true,
        observedDirectors: ["Joel Coen", "Ethan Coen"],
        observedRuntime: 117,
      },
    ]);
  });

  test.each([
    [
      "Ring (1998)",
      movie(2671, "Ring - Das Original", 1998, "リング"),
      movie(9706, "Ring - Spiral", 1998, "らせん", 150),
      "Ring",
    ],
    [
      "Into the Wild - In die Wildnis",
      movie(5915, "Into the Wild", 2007),
      movie(1217246, "Into the Wild", 2023, "Into the Wild", 150),
      "In die Wildnis - Allein nach Alaska",
    ],
  ] as const)(
    "uses official aliases to resolve ambiguous search results: %s",
    async (title, correct, wrong, alias) => {
      mockTmdb((url) =>
        Response.json(
          url.pathname.endsWith("/alternative_titles")
            ? {
                titles: url.pathname.includes(`/${correct.id}/`)
                  ? [{ title: alias }]
                  : [],
              }
            : { results: [wrong, correct] },
        ),
      );
      expect(
        (await new TmdbMovieMatcher().evaluate(title)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(correct.id);
    },
  );

  test("does not guess which Moscas an unofficial translated subtitle refers to", async () => {
    expect(
      (
        await evaluate("Moscas - Fliegen und andere Gäste", [
          movie(1437703, "Moscas", 2026),
          movie(1177908, "Moscas", 2023),
        ])
      ).acceptedCandidate,
    ).toBeNull();
    expect(
      (
        await evaluate("Moscas - Fliegen und andere Gäste", [
          movie(1437703, "Moscas", 2026),
        ])
      ).acceptedCandidate,
    ).toBeNull();
  });

  test("does not infer a bilingual identity when official aliases are absent", async () => {
    expect(
      (
        await evaluate("Into the Wild - In die Wildnis", [
          movie(5915, "Into the Wild", 2007),
        ])
      ).acceptedCandidate,
    ).toBeNull();
  });

  test("recognizes a bilingual title using TMDB's primary and original titles", async () => {
    expect(
      (
        await evaluate(
          "Gruppo di famiglia in un interno - Gewalt und Leidenschaft",
          [
            movie(
              56142,
              "Gewalt und Leidenschaft",
              1974,
              "Gruppo di Famiglia in un Interno",
            ),
          ],
        )
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(56142);
  });

  test("source-backed official title aliases corroborate only complete matching identities", async () => {
    const title = "Gioia mia - Mein Sommer mit Nonna";
    let knownDirector = true;
    let ambiguous = false;
    let poster = true;
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname.startsWith("/3/movie/"))
        return Response.json({
          runtime: 92,
          credits: {
            crew: knownDirector
              ? [{ job: "Director", name: "Margherita Spampinato" }]
              : [],
          },
        });
      return Response.json({
        results: [1510325, ...(ambiguous ? [1510326] : [])].map((id) => ({
          ...movie(id, "Mein Sommer bei Nonna", 2025, "Gioia mia"),
          poster_path: poster ? "/poster.jpg" : null,
        })),
      });
    });
    const alias = {
      title,
      originalTitle: "Gioia mia",
      director: "Margherita Spampinato",
      productionYear: 2025,
      runtimeMinutes: 90,
      sourceUrl:
        "https://www.cinema-italia.net/filme.php?selectedday=17&selectedfilm=3",
    };
    const evidence = {
      originalTitle: "Gioia mia",
      director: "Margherita Spampinato",
      productionYear: 2025,
      runtimeMinutes: 90,
    };
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate,
    ).toBeNull();
    expect(
      (
        await matcher.evaluate(title, {
          ...evidence,
          officialTitleAliases: [alias],
        })
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(1510325);
    for (const changed of [
      { title: "An invented subtitle" },
      { originalTitle: "Another film" },
      { director: "Another Director" },
      { productionYear: 2024 },
      { runtimeMinutes: 120 },
    ])
      expect(
        (
          await matcher.evaluate(title, {
            ...evidence,
            officialTitleAliases: [{ ...alias, ...changed }],
          })
        ).acceptedCandidate,
      ).toBeNull();
    for (const changed of [
      { productionYear: 2024 },
      { director: "Another Director" },
      { runtimeMinutes: 120 },
      { originalTitle: "Another original" },
    ])
      expect(
        (
          await matcher.evaluate(title, {
            ...evidence,
            ...changed,
            officialTitleAliases: [alias],
          })
        ).acceptedCandidate,
      ).toBeNull();
    expect(
      (
        await matcher.evaluate("Gioia mia 2 - Mein Sommer mit Nonna", {
          ...evidence,
          officialTitleAliases: [alias],
        })
      ).acceptedCandidate,
    ).toBeNull();
    knownDirector = false;
    expect(
      (
        await new TmdbMovieMatcher().evaluate(title, {
          ...evidence,
          officialTitleAliases: [alias],
        })
      ).acceptedCandidate,
    ).toBeNull();
    knownDirector = true;
    ambiguous = true;
    expect(
      (
        await new TmdbMovieMatcher().evaluate(title, {
          ...evidence,
          officialTitleAliases: [alias],
        })
      ).decisionReason,
    ).toBe("ambiguous");
    ambiguous = false;
    poster = false;
    expect(
      (
        await new TmdbMovieMatcher().evaluate(title, {
          ...evidence,
          officialTitleAliases: [alias],
        })
      ).acceptedCandidate,
    ).toMatchObject({ tmdbMovieId: 1510325, posterPath: null });
  }, 30_000);

  test("a poster cannot break a tie between remakes", async () => {
    const result = await evaluate("Sabrina", [
      movie(6620, "Sabrina", 1954),
      { ...movie(11860, "Sabrina", 1995), poster_path: null },
    ]);
    expect(result.decisionReason).toBe("ambiguous");
    expect(result.acceptedCandidate).toBeNull();
  });

  test("Der Film needs the full base title, director and runtime", async () => {
    const matcher = new TmdbMovieMatcher();
    const evidence = { director: "Marc-Uwe Kling", runtimeMinutes: 75 };
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      if (url.pathname === "/3/movie/1619903")
        return Response.json({
          runtime: 75,
          credits: { crew: [{ job: "Director", name: evidence.director }] },
        });
      return Response.json({
        results:
          url.searchParams.get("query") === "Das NEINhorn"
            ? [movie(1619903, "Das Neinhorn", 2027)]
            : [],
      });
    });
    const title = "Das NEINhorn – Der Film!";
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate?.tmdbMovieId,
    ).toBe(1619903);
    for (const input of [
      {},
      { ...evidence, director: "Other" },
      { ...evidence, runtimeMinutes: 81 },
    ]) {
      expect(
        (await matcher.evaluate(title, input)).acceptedCandidate,
      ).toBeNull();
    }
    expect(
      (await matcher.evaluate("Das NEINhorn - Die Rückkehr", evidence))
        .acceptedCandidate,
    ).toBeNull();
  });

  test("requires a recorded title translation rather than inferring it from identity metadata", async () => {
    let ambiguous = false;
    let recordedTranslation = false;
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? {
              titles: recordedTranslation
                ? [{ title: "Das Leben als Erwachsene" }]
                : [],
            }
          : /^\/3\/movie\/\d+$/.test(url.pathname)
            ? {
                runtime: 95,
                credits: { crew: [{ job: "Director", name: "Greta Scarano" }] },
              }
            : {
                results: [
                  movie(1421309, "La vita da grandi", 2025),
                  ...(ambiguous
                    ? [movie(1421310, "La vita da grandi", 2025)]
                    : []),
                ],
              },
      ),
    );
    const matcher = new TmdbMovieMatcher();
    const title = "La vita da grandi - Das Leben als Erwachsene";
    const evidence = {
      productionYear: 2025,
      runtimeMinutes: 95,
      director: "Greta Scarano",
    };
    expect(
      (await matcher.evaluate(title, evidence)).acceptedCandidate,
    ).toBeNull();
    recordedTranslation = true;
    const corroboratedMatcher = new TmdbMovieMatcher();
    expect(
      (await corroboratedMatcher.evaluate(title, evidence)).acceptedCandidate
        ?.tmdbMovieId,
    ).toBe(1421309);
    expect(
      (
        await corroboratedMatcher.evaluate(title, {
          ...evidence,
          runtimeMinutes: 100,
        })
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(1421309);
    for (const conflicting of [
      { ...evidence, productionYear: 2024 },
      { ...evidence, runtimeMinutes: 101 },
      { ...evidence, director: "Another Director" },
      { ...evidence, originalTitle: "Another film" },
    ]) {
      expect(
        (await corroboratedMatcher.evaluate(title, conflicting))
          .acceptedCandidate,
      ).toBeNull();
    }
    for (const unsupportedTitle of [
      "Another film - Das Leben als Erwachsene",
      "La vita da grandi 2 - Das Leben als Erwachsene",
      "La vita da grandi - Das Leben als Erwachsene 2",
    ]) {
      expect(
        (await corroboratedMatcher.evaluate(unsupportedTitle, evidence))
          .acceptedCandidate,
      ).toBeNull();
    }
    ambiguous = true;
    expect(
      (await new TmdbMovieMatcher().evaluate(title, evidence)).decisionReason,
    ).toBe("ambiguous");
  }, 15_000);

  test("does not discard a named installment despite complete metadata for its predecessor", async () => {
    mockTmdb((url) =>
      Response.json(
        url.pathname.endsWith("/alternative_titles")
          ? { titles: [] }
          : url.pathname.startsWith("/3/movie/")
            ? {
                runtime: 155,
                credits: {
                  crew: [{ job: "Director", name: "Denis Villeneuve" }],
                },
              }
            : { results: [movie(438631, "Dune", 2021)] },
      ),
    );
    const evidence = {
      originalTitle: "Dune",
      productionYear: 2021,
      director: "Denis Villeneuve",
      runtimeMinutes: 155,
    };
    const matcher = new TmdbMovieMatcher();
    expect(
      (await matcher.evaluate("Dune", evidence)).acceptedCandidate?.tmdbMovieId,
    ).toBe(438631);
    expect(
      (await matcher.evaluate("Dune - Messiah", evidence)).acceptedCandidate,
    ).toBeNull();
  });

  test.each([
    ["Triple 9", movie(146198, "Triple 9", 2016)],
    ["Marathon Man", movie(10518, "Der Marathon-Mann", 1976, "Marathon Man")],
  ] as const)(
    "does not mistake a movie title for a multi-film programme: %s",
    async (title, correct) => {
      expect(
        (await evaluate(title, [correct])).acceptedCandidate?.tmdbMovieId,
      ).toBe(correct.id);
    },
  );

  test.each([
    [
      "Der Herr der Ringe 1 (Extended Version) (25th Anniversary)",
      movie(
        120,
        "Der Herr der Ringe - Die Gefährten",
        2001,
        "The Lord of the Rings: The Fellowship of the Ring",
      ),
      "The Lord of the Rings I: The Fellowship of the Ring",
    ],
    [
      "Der Herr der Ringe 2 (Extended Version)",
      movie(
        121,
        "Der Herr der Ringe - Die zwei Türme",
        2002,
        "The Lord of the Rings: The Two Towers",
      ),
      "The Lord of the Rings 2: The Two Towers",
    ],
    [
      "Der Herr der Ringe 3 (Extended Version)",
      movie(
        122,
        "Der Herr der Ringe - Die Rückkehr des Königs",
        2003,
        "The Lord of the Rings: The Return of the King",
      ),
      "The Lord of the Rings III: The Return of the King",
    ],
  ] as const)(
    "uses official alternate titles to establish a localized franchise ordinal: %s",
    async (title, correct, alias) => {
      mockTmdb((url) => {
        if (url.pathname.endsWith("/alternative_titles")) {
          return Response.json({
            titles: url.pathname.includes(`/${correct.id}/`)
              ? [{ title: alias }]
              : [],
          });
        }
        return Response.json({
          results: [
            movie(123, "Der Herr der Ringe", 1978, "The Lord of the Rings"),
            correct,
          ],
        });
      });
      expect(
        (await new TmdbMovieMatcher().evaluate(title)).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(correct.id);
    },
  );

  test("retrieves the official Roman-numeral title when Arabic-number searches miss it", async () => {
    const correct = movie(
      11281,
      "Halloween II - Das Grauen kehrt zurück",
      1981,
      "Halloween II",
    );
    mockTmdb((url) => {
      if (url.pathname.endsWith("/alternative_titles"))
        return Response.json({ titles: [] });
      const query = url.searchParams.get("query")?.toLowerCase();
      return Response.json({
        results:
          query === "halloween ii - das grauen kehrt zurück"
            ? [correct]
            : [movie(1036064, "Once Halloween 2", 2019)],
      });
    });
    expect(
      (
        await new TmdbMovieMatcher().evaluate(
          "Halloween 2 - Das Grauen kehrt zurück",
        )
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(11281);
  });

  test.each(auditedSneakTitles)(
    "does not guess a movie for an unknown screening: %s",
    async (title) => {
      const result = await evaluate(title, [
        movie(1187059, "Sneak Over", 2024),
        movie(1220030, "All In Sneak Preview", 2024),
        movie(301325, "#Horror", 2015),
      ]);
      expect(result.acceptedCandidate).toBeNull();
      expect(result.bestCandidate).toBeNull();
    },
  );

  test("does not replace Dune with the more popular Part Two", async () => {
    const result = await evaluate("Dune (2021)", [
      movie(693134, "Dune: Part Two", 2024, "Dune: Part Two", 150),
      movie(438631, "Dune", 2021, "Dune", 25),
    ]);
    expect(result.acceptedCandidate?.tmdbMovieId).toBe(438631);
    const absent = await evaluate("Dune", [
      movie(693134, "Dune: Part Two", 2024, "Dune: Part Two", 150),
    ]);
    expect(absent.acceptedCandidate).toBeNull();
  });

  test("finds Frühstück bei Audrey without deleting its first title word", async () => {
    const result = await evaluate("Frühstück bei Audrey", [
      movie(1309396, "Frühstück bei Audrey", 2026, "La Poupée"),
    ]);
    expect(result.normalizedTitle).toBe("fruhstuck bei audrey");
    expect(result.acceptedCandidate?.tmdbMovieId).toBe(1309396);
  });

  test.each([
    [
      "When Harry Met Sally...",
      "when harry met sally",
      movie(639, "Harry und Sally", 1989, "When Harry Met Sally..."),
    ],
    ["Metropolis", "metropolis", movie(19, "Metropolis", 1927)],
  ] as const)(
    "does not confuse movie words with the MET performance brand: %s",
    async (title, normalized, correct) => {
      const result = await evaluate(title, [correct]);
      expect(result.normalizedTitle).toBe(normalized);
      expect(result.acceptedCandidate?.tmdbMovieId).toBe(correct.id);
    },
  );

  test.each([
    "Sneak Over (OV)",
    "Sneak Over OV",
    "Sneak Over (2024)",
    "  **Sneak   Over (OV) | CinemaxX**  ",
  ])("still matches a real film with Sneak in its name: %s", async (title) => {
    expect(
      (await evaluate(title, [movie(1187059, "Sneak Over", 2024)]))
        .acceptedCandidate?.tmdbMovieId,
    ).toBe(1187059);
  });

  test.each([
    [
      "Niko - Reise zu den Polarlichtern",
      movie(717196, "Niko - Reise zu den Polarlichtern", 2024),
      movie(1, "Niko - Ein Rentier hebt ab", 2008),
    ],
    [
      "Der Herr der Ringe - Die Gefährten",
      movie(120, "Der Herr der Ringe - Die Gefährten", 2001),
      movie(121, "Der Herr der Ringe - Die zwei Türme", 2002),
    ],
  ] as const)(
    "does not erase a named subtitle to choose another film in the series: %s",
    async (title, correct, wrong) => {
      expect(
        (await evaluate(title, [wrong, correct])).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(correct.id);
      expect((await evaluate(title, [wrong])).acceptedCandidate).toBeNull();
    },
  );

  test.each([
    ["올드보이 (2003)", movie(670, "Oldboy", 2003, "올드보이")],
    ["回路 (2001)", movie(27324, "Pulse", 2001, "回路")],
    [
      "2001: Odyssee im Weltraum",
      movie(62, "2001: Odyssee im Weltraum", 1968, "2001: A Space Odyssey"),
    ],
  ] as const)(
    "preserves original-script titles and numbers that belong to the title: %s",
    async (title, correct) => {
      expect(
        (await evaluate(title, [correct])).acceptedCandidate?.tmdbMovieId,
      ).toBe(correct.id);
    },
  );

  test.each([
    [
      "Festtagsspaß mit Peppa - Das Kinoerlebnis",
      movie(1650896, "Festtagsspaß mit Peppa", 2026),
    ],
    [
      "CineSpecial: Der Herr der Ringe - Die zwei Türme (Extended)",
      movie(121, "Der Herr der Ringe - Die zwei Türme", 2002),
    ],
    [
      "CineSpecial: Der Herr der Ringe - Die Rückkehr des Königs (Extended)",
      movie(122, "Der Herr der Ringe - Die Rückkehr des Königs", 2003),
    ],
    [
      "CineSpecial: Der Herr der Ringe - Die Gefährten (Extended)",
      movie(120, "Der Herr der Ringe - Die Gefährten", 2001),
    ],
    [
      "CineSpecial: Halloween - Die Nacht des Grauens (4K)",
      movie(948, "Halloween - Die Nacht des Grauens", 1978),
    ],
    [
      "FILMKUNST: Vaterland (2026)",
      movie(1437696, "Vaterland", 2026, "Ojczyzna"),
    ],
    [
      "V&K: Terminator 2: Tag der Abrechnung 35th Anniversary",
      movie(
        280,
        "Terminator 2 - Tag der Abrechnung",
        1991,
        "Terminator 2: Judgment Day",
      ),
    ],
    [
      "DER HERR DER RINGE - DIE GEFÄHRTEN - JUBILÄUM 25 JAHRE",
      movie(120, "Der Herr der Ringe - Die Gefährten", 2001),
    ],
    [
      "Dune: Part Three Early Fan Preview",
      movie(1170608, "Dune: Part Three", 2026),
    ],
    ["Dune: Part Three Vorpremiere", movie(1170608, "Dune: Part Three", 2026)],
  ] as const)(
    "matches a film behind cinema presentation labels: %s",
    async (title, correct) => {
      const result = await evaluate(title, [
        movie(717256, "Threading The Cine-Kodak Special", 1955),
        correct,
      ]);
      expect(result.acceptedCandidate?.tmdbMovieId).toBe(correct.id);
    },
  );

  test.each([
    [
      "Halloween 2 - Das Grauen kehrt zurück",
      movie(
        11281,
        "Halloween II - Das Grauen kehrt zurück",
        1981,
        "Halloween II",
      ),
      movie(24150, "Halloween II", 2009),
    ],
    [
      "Die Tribute von Panem 3 - Mockingjay Teil 1",
      movie(131631, "Die Tribute von Panem – Mockingjay Teil 1", 2014),
      movie(131634, "Die Tribute von Panem – Mockingjay Teil 2", 2015),
    ],
    [
      "NIKO 3 – REISE ZU DEN POLARLICHTERN",
      movie(717196, "Niko - Reise zu den Polarlichtern", 2024),
      movie(139146, "Niko 2 - Kleines Rentier, großer Held", 2012),
    ],
    [
      "Meine Freundin Conni 2 - Abenteuer mit Kranich Klaus",
      movie(
        1422407,
        "Meine Freundin Conni - Abenteuer Mit Kranich Klaus",
        2026,
        "Meine Freundin Conni 2",
      ),
      movie(682875, "Meine Freundin Conni - Geheimnis um Kater Mau", 2020),
    ],
  ] as const)(
    "resolves ordinal aliases without confusing installments: %s",
    async (title, correct, wrong) => {
      expect(
        (await evaluate(title, [wrong, correct])).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(correct.id);
      expect((await evaluate(title, [wrong])).acceptedCandidate).toBeNull();
    },
  );

  test.each([
    [
      "OLDBOY (2003)",
      movie(670, "Oldboy", 2003, "올드보이"),
      movie(87516, "Oldboy", 2013),
    ],
    [
      "Das Ding aus einer anderen Welt (1951)",
      movie(10785, "Das Ding aus einer anderen Welt", 1951),
      movie(1091, "Das Ding aus einer anderen Welt", 1982),
    ],
    [
      "Ring (1998)",
      movie(2671, "Ring - Das Original", 1998, "リング"),
      movie(565, "Ring", 2002),
    ],
    [
      "Pulse (2001)",
      movie(27324, "Pulse", 2001, "回路"),
      movie(9682, "Pulse", 2006),
    ],
    [
      "HEXEN HEXEN (1990)",
      movie(10166, "Hexen hexen", 1990),
      movie(531219, "Hexen hexen", 2020),
    ],
    ["HEIDI (1965)", movie(94995, "Heidi", 1965), movie(365045, "Heidi", 2015)],
    [
      "Emil und die Detektive (2026)",
      movie(1426805, "Emil und die Detektive", 2026),
      movie(10556, "Emil und die Detektive", 2001),
    ],
    [
      "Vaterland (2026)",
      movie(1437696, "Vaterland", 2026, "Ojczyzna"),
      movie(11248, "Vaterland", 1994, "Fatherland"),
    ],
  ] as const)(
    "uses the explicit year to disambiguate versions: %s",
    async (title, correct, wrong) => {
      expect(
        (await evaluate(title, [{ ...wrong, popularity: 150 }, correct]))
          .acceptedCandidate?.tmdbMovieId,
      ).toBe(correct.id);
      expect((await evaluate(title, [wrong])).acceptedCandidate).toBeNull();
    },
  );

  test("abstains from bare same-title remakes instead of guessing by popularity", async () => {
    for (const title of ["Emil und die Detektive", "Vaterland", "Dune"]) {
      const result = await evaluate(title, [
        movie(1, title, 1964, title, 150),
        movie(2, title, 2026),
      ]);
      expect(result.acceptedCandidate).toBeNull();
    }
    expect(
      (
        await evaluate("Dune", [
          movie(841, "Der Wüstenplanet", 1984, "Dune", 10),
          movie(438631, "Dune", 2021, "Dune", 40),
        ])
      ).acceptedCandidate,
    ).toBeNull();
    expect(
      (
        await evaluate("Terminator 2 (OV, 70mm)", [
          movie(66664, "Contaminator", 1989, "Terminator 2", 1.1709),
          movie(
            280,
            "Terminator 2 - Tag der Abrechnung",
            1991,
            "Terminator 2: Judgment Day",
            34.9553,
          ),
        ])
      ).acceptedCandidate?.tmdbMovieId,
    ).toBe(280);
  });

  test.each([
    [
      "RBO 2026/27: Manon (The Royal Ballet)",
      movie(
        1702757,
        "RBO 2026/27: Manon (The Royal Ballet)",
        2026,
        "Royal Ballet & Opera 2026/27: Manon",
      ),
      movie(671338, "Manon (The Royal Ballet)", 2018),
    ],
    [
      "RBO Live 2026-27: The Royal Opera Tosca",
      movie(1702784, "RBO 2026/27: Tosca (The Royal Opera)", 2027),
      movie(1011349, "The Royal Opera House: Madama Butterfly", 2022),
    ],
    [
      "MET Opera: Otello (2027)",
      movie(1703634, "The Metropolitan Opera 2026/27: Otello", 2027),
      movie(198469, "Otello", 1986),
    ],
    [
      "Met Opera: Manon (2027)",
      movie(1703631, "The Metropolitan Opera 2026/27: Manon", 2027),
      movie(504210, "Massenet: Manon", 2012),
    ],
  ] as const)(
    "retains production/season identity for event cinema: %s",
    async (title, correct, wrong) => {
      expect(
        (await evaluate(title, [wrong, correct])).acceptedCandidate
          ?.tmdbMovieId,
      ).toBe(correct.id);
      expect((await evaluate(title, [wrong])).acceptedCandidate).toBeNull();
    },
  );

  test.each([
    "The Royal Opera House: La Bohème",
    "Verdi: Otello",
    "  *Verdi: Otello* | CinemaxX  ",
    "  *Der Herr der Ringe Triple* | CinemaxX  ",
    "MET OPERA: Verdi OTELLO",
    "Massenet: Manon (MET live im Kino)",
    "Live aus der MET: Verdi: Otello",
    "Live aus der MET: Massenet: Manon",
    "Panem-Mockingjay 1+2",
    "Herr der Ringe Ext. Trilogie",
    "Der Herr der Ringe Triple (Extended Version)",
    "Die Tribute von Panem 1-4 (2D)",
    "Lord Of The Rings Triple (Extended Version - English)",
  ])(
    "does not replace an ambiguous production or multi-film programme with one film: %s",
    async (title) => {
      expect(
        (
          await evaluate(title, [
            movie(1011349, "The Royal Opera House: Madama Butterfly", 2022),
            movie(198469, "Otello", 1986),
            movie(123, "Der Herr der Ringe", 1978),
            movie(131631, "Die Tribute von Panem – Mockingjay Teil 1", 2014),
          ])
        ).acceptedCandidate,
      ).toBeNull();
    },
  );
});
