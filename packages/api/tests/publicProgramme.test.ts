import { expect, mock, test } from "bun:test";

import type { Prisma } from "@waslaeuftin/db";
import type { db as prismaDb } from "@waslaeuftin/db/client";
import {
  groupProgramme,
  publicShowingSelect,
} from "@waslaeuftin/api/internal/publicProgramme";
import { getScheduleDayShowingFilter } from "@waslaeuftin/api/internal/scheduleDay";

await mock.module("@waslaeuftin/db/client", () => ({ db: {} }));
await mock.module("@waslaeuftin/api/internal/umami", () => ({
  getAnalyticsPlatform: () => undefined,
  getAnalyticsSource: () => "web",
  trackCinemaView: () => Promise.resolve(),
  trackCityView: () => Promise.resolve(),
  trackMobileEvent: () => Promise.resolve(),
}));
const { cinemaRouter } =
  await import("@waslaeuftin/api/internal/router/cinema");
const { citiesRouter } =
  await import("@waslaeuftin/api/internal/router/cities");

const slot = (id: number, movieId: number, cinemaId: number) => ({
  id,
  movieId,
  cinemaId,
  dateTime: new Date("2099-06-15T18:00:00Z"),
  bookingUrl: null,
  rawMovieName: "Dune (IMAX 3D)",
  showingAdditionalData: [],
  isListed: true,
  sourceMetadata: { privateFixture: "x".repeat(1000) },
  sourceEvidence: { privateFixture: true },
  matchEvaluation: { privateFixture: true },
  movie: {
    id: movieId,
    name: "Dune",
    coverUrl: null,
    tmdbMetadata: {
      tmdbId: movieId,
      title: "Dune",
      originalTitle: "Dune",
      overview: null,
      tagline: null,
      posterPath: null,
      backdropPath: null,
      releaseDate: "1984-12-14",
      runtime: null,
      popularity: null,
      voteAverage: null,
      voteCount: null,
      genres: null,
      certification: null,
      trailerUrl: null,
      keywordsJson: [],
      directors: [
        {
          id: 1,
          name: "Director",
          profilePath: "/director.jpg",
          privateFixture: true,
        },
        { invalid: true },
      ],
      cast: [{ id: 2, name: "Actor", character: "Hero" }],
      productionCompanies: { malformed: true },
    },
  },
});
test.each(["UNITED_KINGDOM", "IRELAND", "ITALY"] as const)(
  "a %s listing uses its own title and rating without changing the German film",
  async (country) => {
    const de = slot(10, 1, 2);
    de.movie.name = "Der Wüstenplanet";
    const gb = { ...de, id: 11, cinemaId: 3, rawMovieName: "Dune" };
    const db = {
      $queryRaw: () =>
        Promise.resolve([
          {
            id: 11,
            rawMovieName: "Dune",
            fallback: { certification: "12A", overview: "English synopsis" },
          },
        ]),
    } as unknown as typeof prismaDb;
    const result = await groupProgramme(db, [
      { country: "GERMANY", showings: [de] },
      { country, showings: [gb] },
    ]);
    expect(result[0]?.movies[0]?.name).toBe("Der Wüstenplanet");
    expect(result[1]?.movies[0]).toMatchObject({
      name: "Dune",
      movieId: 1,
      tmdbMetadata: {
        tmdbId: 1,
        certification: "12A",
        overview: "English synopsis",
      },
    });
    expect(result[1]?.movies[0]?.showings[0]?.timeZone).toBe(
      country === "ITALY"
        ? "Europe/Rome"
        : country === "IRELAND"
          ? "Europe/Dublin"
          : "Europe/London",
    );
  },
);

const fixtures = [
  {
    id: 1,
    name: "Berlin Mitte",
    slug: "mitte",
    country: "GERMANY",
    city: { name: "Berlin", slug: "berlin" },
    showings: [slot(1, 10, 1), slot(2, 20, 1)],
  },
  {
    id: 2,
    name: "Bonn Mitte",
    slug: "mitte",
    country: "GERMANY",
    city: { name: "Bonn", slug: "bonn" },
    showings: [slot(3, 10, 2)],
  },
  {
    id: 3,
    name: "Unique",
    slug: "unique",
    country: "GERMANY",
    city: { name: "Berlin", slug: "berlin" },
    showings: [],
  },
];

interface Query {
  where: { slug?: string; id?: number | { in: number[] } };
  select?: { id: true };
  include?: {
    showings: {
      select: typeof publicShowingSelect;
      where: Prisma.ShowingWhereInput;
    };
  };
}

const createFixtureCallers = (headers = new Headers()) => {
  const queries: Query[] = [];
  const movieQueries: {
    where: { tmdbMovieId: number };
    select: { id: true };
  }[] = [];
  const project = (cinema: (typeof fixtures)[number], query: Query) => {
    expect(query.include?.showings.select).toEqual(publicShowingSelect);
    const where = query.include?.showings.where;
    return {
      ...cinema,
      showings: cinema.showings
        .filter((row) => !where?.movieId || row.movieId === where.movieId)
        .map(
          ({
            sourceMetadata: _metadata,
            sourceEvidence: _evidence,
            matchEvaluation: _evaluation,
            ...row
          }) => row,
        ),
    };
  };
  const matching = (query: Query) =>
    fixtures.filter(
      (row) =>
        (!query.where.slug || row.slug === query.where.slug) &&
        (!query.where.id ||
          (typeof query.where.id === "number"
            ? row.id === query.where.id
            : query.where.id.in.includes(row.id))),
    );
  const db = {
    $queryRaw: () =>
      Promise.resolve(
        fixtures.map((row) => ({ id: row.id, distance_km: row.id })),
      ),
    movie: {
      findUnique: (query: (typeof movieQueries)[number]) => {
        movieQueries.push(query);
        return Promise.resolve(
          query.where.tmdbMovieId === 123 ? { id: 10 } : null,
        );
      },
    },
    cinema: {
      findMany: (query: Query) => {
        queries.push(query);
        const rows = matching(query);
        return Promise.resolve(
          query.select
            ? rows.slice(0, 2).map(({ id }) => ({ id }))
            : rows.map((row) => project(row, query)),
        );
      },
      findFirst: (query: Query) => {
        queries.push(query);
        const row = matching(query)[0];
        return Promise.resolve(row ? project(row, query) : null);
      },
    },
    city: {
      findUnique: (query: {
        include: { cinemas: { include: Query["include"] } };
      }) =>
        Promise.resolve({
          name: "Berlin",
          slug: "berlin",
          cinemas: fixtures.map((row) =>
            project(row, { where: {}, include: query.include.cinemas.include }),
          ),
        }),
    },
  } as unknown as typeof prismaDb;
  const context = { db, headers };
  return {
    cinemas: cinemaRouter.createCaller(context),
    cities: citiesRouter.createCaller(context),
    queries,
    movieQueries,
  };
};
const location = { latitude: 52.52, longitude: 13.4, maxDistanceKm: 20 };

test("TMDB detail routes resolve the unique catalogue ID before filtering showings", async () => {
  const { cinemas, queries, movieQueries } = createFixtureCallers();
  const nearby = await cinemas.getNearbyCinemasForMovie({
    ...location,
    tmdbMovieId: 123,
  });
  expect(nearby?.movieId).toBe(10);
  expect(nearby?.cinemas.map(({ cinema }) => cinema.id)).toEqual([1, 2]);
  expect(queries[0]?.include?.showings.where).toEqual({
    isListed: true,
    dateTime: { gte: expect.any(Date) as Date },
    movieId: 10,
  });
  const favorites = await cinemas.getFavoriteMovies({
    cinemaIds: [1, 2],
    tmdbMovieId: 123,
  });
  expect(favorites.map((movie) => movie.movieId)).toEqual([10]);
  expect(queries[1]?.include?.showings.where).toEqual({
    isListed: true,
    dateTime: { gt: expect.any(Date) as Date },
    movieId: 10,
  });
  await cinemas.getFavoriteMovies({
    cinemaIds: [1, 2],
    tmdbMovieId: 123,
    date: new Date("2099-06-15"),
    keepDayMetadata: true,
  });
  expect(queries[2]?.include?.showings.where).toEqual({
    ...getScheduleDayShowingFilter(new Date("2099-06-15")),
    movieId: 10,
  });
  expect(movieQueries).toEqual(
    Array.from({ length: 3 }, () => ({
      where: { tmdbMovieId: 123 },
      select: { id: true },
    })),
  );
});

test("missing TMDB catalogue movies keep empty results without loading cinema programmes", async () => {
  const { cinemas, queries, movieQueries } = createFixtureCallers();
  expect(
    await cinemas.getNearbyCinemasForMovie({ ...location, tmdbMovieId: 999 }),
  ).toBeNull();
  expect(
    await cinemas.getFavoriteMovies({ cinemaIds: [1], tmdbMovieId: 999 }),
  ).toEqual([]);
  expect(
    await cinemas.getFavoriteMovies({
      cinemaIds: [1],
      tmdbMovieId: 999,
      date: new Date("2099-06-15"),
      keepDayMetadata: true,
    }),
  ).toEqual([]);
  expect(queries).toHaveLength(0);
  expect(movieQueries).toHaveLength(3);
});

test("unfiltered favourites and empty cinema selections do not resolve movie IDs", async () => {
  const { cinemas, movieQueries } = createFixtureCallers();
  expect(
    (await cinemas.getFavoriteMovies({ cinemaIds: [1, 2] })).map(
      (movie) => movie.movieId,
    ),
  ).toEqual([10, 20]);
  expect(
    await cinemas.getFavoriteMovies({ cinemaIds: [], tmdbMovieId: 123 }),
  ).toEqual([]);
  expect(movieQueries).toHaveLength(0);
});

test("legacy Expo list keys stay unique without renaming movies for ID-aware clients", async () => {
  const headers = new Headers({ "x-trpc-source": "expo-react" });
  const { cinemas } = createFixtureCallers(headers);
  const legacy = await cinemas.getNearbyMovies(location);
  expect(new Set(legacy.map((movie) => movie.name)).size).toBe(2);
  headers.set("x-movie-keys", "id");
  expect(
    (await cinemas.getFavoriteMovies({ cinemaIds: [1, 2] })).map(
      (movie) => movie.name,
    ),
  ).toEqual(["Dune", "Dune"]);
});

test("the public showing allowlist excludes provider and matching internals", () => {
  expect(Object.keys(publicShowingSelect).sort()).toEqual([
    "bookingUrl",
    "cinemaId",
    "dateTime",
    "id",
    "isListed",
    "movie",
    "movieId",
    "rawMovieName",
    "showingAdditionalData",
  ]);
  expect(
    publicShowingSelect.movie.select.tmdbMetadata.select,
  ).not.toHaveProperty("rawDetails");
});

test("slug-only collisions do not select an arbitrary cinema; ID wins over stale slug", async () => {
  const { cinemas, queries } = createFixtureCallers();
  expect(await cinemas.getCinemaBySlug({ cinemaSlug: "mitte" })).toBeNull();
  expect(queries).toHaveLength(1);
  expect((await cinemas.getCinemaBySlug({ cinemaSlug: "unique" }))?.id).toBe(3);
  expect(queries).toHaveLength(3);
  const exact = await cinemas.getCinemaBySlug({
    cinemaSlug: "old-slug",
    cinemaId: 2,
  });
  expect(exact?.id).toBe(2);
  expect(exact?.slug).toBe("mitte");
  expect(exact?.movies[0]?.movieId).toBe(10);
  expect(queries).toHaveLength(4);
  expect(queries[3]?.where).toEqual({ id: 2 });
  expect(
    await cinemas.getCinemaBySlug({ cinemaSlug: "unique", cinemaId: 999 }),
  ).toBeNull();
  expect(queries).toHaveLength(5);
});

test("an old cinema link returns the retained venue and its programme", async () => {
  const db = {
    cinema: {
      findFirst: ({ where }: Query) =>
        Promise.resolve(
          where.id === 17
            ? { ...fixtures[2], id: 17, canonicalCinemaId: 2 }
            : fixtures.find((row) => row.id === where.id),
        ),
    },
  } as unknown as typeof prismaDb;
  const caller = cinemaRouter.createCaller({ db, headers: new Headers() });
  const cinema = await caller.getCinemaBySlug({
    cinemaId: 17,
    cinemaSlug: "old",
  });
  expect(cinema?.id).toBe(2);
  expect(cinema?.movies.map((movie) => movie.movieId)).toEqual([10]);
});

test("day movie details retain metadata after the last slot without expired tickets or invented distance", async () => {
  const db = {
    cinema: {
      findMany: () =>
        Promise.resolve(
          fixtures.map((cinema) => ({
            ...cinema,
            showings: cinema.showings.map((showing) => ({
              ...showing,
              dateTime: new Date("2000-06-15T18:00:00Z"),
            })),
          })),
        ),
    },
  } as unknown as typeof prismaDb;
  const caller = cinemaRouter.createCaller({ db, headers: new Headers() });
  const day = { cinemaIds: [1, 2], date: new Date("2000-06-15") };
  const movies = await caller.getFavoriteMovies({
    ...day,
    keepDayMetadata: true,
  });
  expect(movies.map((movie) => movie.movieId)).toEqual([10, 20]);
  expect(movies[0]?.tmdbMetadata?.tmdbId).toBe(10);
  expect(movies[0]?.showingsCount).toBe(0);
  expect(movies[0]?.cinemas[0]?.showings).toEqual([]);
  expect(movies[0]?.cinemas[0]?.cinema.distanceKm).toBeNull();
  expect(await caller.getFavoriteMovies(day)).toEqual([]);
});

test("all programme endpoints select public slots and keep catalogue identity", async () => {
  const { cinemas, cities } = createFixtureCallers();
  const nearby = await cinemas.getNearbyCinemas(location);
  expect(nearby[0]?.movies.map((movie) => movie.movieId)).toEqual([10, 20]);
  expect(nearby[0]?.movies[0]?.tmdbMetadata?.directors).toEqual([
    { id: 1, name: "Director", profilePath: "/director.jpg" },
  ]);
  expect(nearby[0]?.movies[0]?.tmdbMetadata?.cast).toEqual([
    { id: 2, name: "Actor", character: "Hero" },
  ]);
  expect(nearby[0]?.movies[0]?.tmdbMetadata?.productionCompanies).toBeNull();
  const city = await cities.getCityMoviesAndShowingsBySlug({ slug: "berlin" });
  expect(city?.cinemas[0]?.movies.map((movie) => movie.movieId)).toEqual([
    10, 20,
  ]);
  const filtered = await cities.getCityMoviesAndShowingsBySlug({
    slug: "berlin",
    movieId: 20,
  });
  expect(
    filtered?.cinemas.map((cinema) => cinema.movies.map((m) => m.movieId)),
  ).toEqual([[20], [], []]);
  const grouped = await cinemas.getNearbyMovies(location);
  expect(grouped.map((movie) => movie.movieId)).toEqual([10, 20]);
  expect(grouped[0]?.cinemas).toHaveLength(2);
  expect(grouped[0]?.showingsCount).toBe(2);
  const favourites = await cinemas.getFavoriteMovies({ cinemaIds: [1, 2] });
  expect(favourites.map((movie) => movie.movieId)).toEqual([10, 20]);
  expect(favourites[0]?.cinemas[0]?.cinema.distanceKm).toBeNull();
  const deepLink = await cinemas.getNearbyCinemasForMovie({
    ...location,
    tmdbMovieId: 123,
  });
  expect(deepLink?.movieId).toBe(10);
  expect(deepLink?.cinemas).toHaveLength(2);
  for (const payload of [nearby, city, grouped, favourites, deepLink]) {
    const json = JSON.stringify(payload);
    expect(json).not.toContain("privateFixture");
    expect(json).not.toContain("sourceMetadata");
    expect(json).not.toContain("sourceEvidence");
    expect(json).not.toContain("matchEvaluation");
    expect(json).toContain('"timeZone":"Europe/Berlin"');
  }
});

test("search skips unused movie queries and retains year information by default", async () => {
  const movieQuery = mock((_query: unknown) =>
    Promise.resolve([
      {
        id: 10,
        name: "Dune",
        coverUrl: null,
        tmdbMovieId: 841,
        tmdbMetadata: { releaseDate: "1984-12-14" },
        showings: [
          { rawMovieName: "Dune: Part One", cinema: { country: "IRELAND" } },
        ],
      },
    ]),
  );
  const db = {
    city: { findMany: () => Promise.resolve([]) },
    cinema: { findMany: () => Promise.resolve([]) },
    movie: { findMany: movieQuery },
  } as unknown as typeof prismaDb;
  const caller = citiesRouter.createCaller({ db, headers: new Headers() });
  expect(
    (await caller.search({ query: "Dune", includeMovies: false })).movies,
  ).toEqual([]);
  expect(movieQuery).not.toHaveBeenCalled();
  const result = await caller.search("Dune");
  expect(movieQuery).toHaveBeenCalledTimes(1);
  expect(movieQuery.mock.calls[0]?.[0]).toMatchObject({
    select: { tmdbMetadata: { select: { releaseDate: true } } },
  });
  expect(result.movies[0]?.tmdbMetadata?.releaseDate).toBe("1984-12-14");
  expect(result.movies[0]).toMatchObject({ id: 10, name: "Dune" });
  expect(result.movies[0]).not.toHaveProperty("showings");
  expect((await caller.search("part one")).movies[0]).toMatchObject({
    id: 10,
    name: "Dune: Part One",
  });
});

test("location search ranks the whole candidate set and retains city coordinate fallback", async () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    id: index + 1,
    name: `City ${String(index).padStart(2, "0")}`,
    slug: `city-${index}`,
    latitude: 0,
    longitude: 12 - index,
  }));
  const cityQuery = mock((_query: unknown) => Promise.resolve(rows));
  const cinemaQuery = mock((_query: unknown) =>
    Promise.resolve(
      rows.map((city) => ({
        id: city.id,
        name: city.name,
        slug: city.slug,
        latitude: null,
        longitude: null,
        city,
      })),
    ),
  );
  const db = {
    city: { findMany: cityQuery },
    cinema: { findMany: cinemaQuery },
  } as unknown as typeof prismaDb;
  const caller = citiesRouter.createCaller({ db, headers: new Headers() });
  const result = await caller.search({
    query: "",
    location: { latitude: 0, longitude: 0 },
  });
  expect(result.cities.map((city) => city.id)).toEqual([12, 11, 10, 9, 8]);
  expect(result.cinemas.map((cinema) => cinema.id)).toEqual([12, 11, 10, 9, 8]);
  expect(cityQuery.mock.calls[0]?.[0]).toMatchObject({ take: undefined });
  expect(cinemaQuery.mock.calls[0]?.[0]).toMatchObject({ take: undefined });
});

test("independent search queries start before any of them finishes", async () => {
  const started: string[] = [];
  let finish: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const query = (name: string) => () => {
    started.push(name);
    return gate.then(() => []);
  };
  const db = {
    city: { findMany: query("city") },
    cinema: { findMany: query("cinema") },
    movie: { findMany: query("movie") },
  } as unknown as typeof prismaDb;
  const caller = citiesRouter.createCaller({ db, headers: new Headers() });
  const pending = caller.search("Dune");
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  // Always release the pending request, even if this assertion regresses.
  finish();
  expect(started).toEqual(["city", "cinema", "movie"]);
  await pending;
});
