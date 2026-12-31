import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import type { Cinema, Prisma } from "@waslaeuftin/db";
import { providerSourceKey } from "@waslaeuftin/helpers/catalogUpdater/providerSourceKey";

const upsertedMovies: unknown[] = [];
const createdShowings: unknown[] = [];
let storedShowings: Prisma.ShowingCreateManyInput[] = [];
let existingMovies: Array<{
  id: number;
  canonicalKey: string;
  name: string;
  normalizedTitle: string;
  tmdbMovieId: number | null;
  coverUrl: string | null;
  coverStorageKey: string | null;
  coverConfidence: number | null;
  tmdbSearchFailedOn: Date | null;
}> = [];
let storedTmdbMetadataIds = new Set<number>();
type AcceptedCandidate = {
  tmdbMovieId: number;
  title: string;
  posterPath: string | null;
  confidence: number;
};
let acceptedCandidate: AcceptedCandidate | null = null;
let fetchTmdbMovieDetailsError: Error | null = null;
let evaluationError: Error | null = null;
const evaluationErrorsByTitle = new Map<string, Error>();
const acceptedCandidatesByYear = new Map<number, AcceptedCandidate>();
let cachedShowings: object[] = [];
const storedMappings = new Map<number, number>();
let providerCinemas: Cinema[] = [];

type ShowingWhere = {
  id?: { notIn: number[] };
  cinemaId?: number | { in: number[] };
  movieId?: number;
  rawMovieName?: string;
  isListed?: boolean;
  dateTime?:
    Date | string | { gte?: Date; lt?: Date; in?: Date[]; notIn?: Date[] };
  sourceProvider?: string | null | { in: string[] };
  providerFilmId?: string | null;
  providerSessionId?: string;
  sourceEvidence?: { equals: unknown };
  matcherVersion?: number | null;
  OR?: ShowingWhere[];
};
const matchesShowing = (
  row: Prisma.ShowingCreateManyInput,
  where: ShowingWhere,
): boolean => {
  if (row.id !== undefined && where.id?.notIn.includes(row.id)) return false;
  for (const field of [
    "movieId",
    "rawMovieName",
    "providerFilmId",
    "matcherVersion",
  ] as const) {
    if (where[field] !== undefined && (row[field] ?? null) !== where[field])
      return false;
  }
  if (
    where.providerSessionId !== undefined &&
    (row.providerSessionId ?? "") !== where.providerSessionId
  )
    return false;
  if (
    where.sourceProvider !== undefined &&
    (typeof where.sourceProvider === "object" && where.sourceProvider !== null
      ? !where.sourceProvider.in.includes(row.sourceProvider ?? "")
      : (row.sourceProvider ?? null) !== where.sourceProvider)
  )
    return false;
  if (where.isListed !== undefined && (row.isListed ?? true) !== where.isListed)
    return false;
  if (
    where.cinemaId !== undefined &&
    (typeof where.cinemaId === "number"
      ? row.cinemaId !== where.cinemaId
      : !where.cinemaId.in.includes(row.cinemaId))
  )
    return false;
  if (where.sourceEvidence && row.sourceEvidence != null) return false;
  const date = new Date(row.dateTime).getTime();
  const filter = where.dateTime;
  if (filter instanceof Date || typeof filter === "string") {
    if (date !== new Date(filter).getTime()) return false;
  } else if (filter) {
    if (filter.gte && date < filter.gte.getTime()) return false;
    if (filter.lt && date >= filter.lt.getTime()) return false;
    if (filter.notIn?.some((value) => value.getTime() === date)) return false;
    if (filter.in && !filter.in.some((value) => value.getTime() === date))
      return false;
  }
  return !where.OR || where.OR.some((clause) => matchesShowing(row, clause));
};
const updateShowings = async (params: {
  where?: ShowingWhere;
  data: Partial<Prisma.ShowingCreateManyInput>;
}) => {
  const rows = storedShowings.filter((row) =>
    matchesShowing(row, params.where ?? {}),
  );
  for (const row of rows) Object.assign(row, params.data);
  return { count: rows.length };
};
const deleteShowings = async (params?: { where?: ShowingWhere }) => {
  const before = storedShowings.length;
  storedShowings = storedShowings.filter(
    (row) => !matchesShowing(row, params?.where ?? {}),
  );
  return { count: before - storedShowings.length };
};

const createShowings = async (params: {
  data: Prisma.ShowingCreateManyInput[];
}) => {
  let count = 0;
  for (const row of params.data) {
    if (
      storedShowings.some(
        (existing) =>
          existing.cinemaId === row.cinemaId &&
          existing.movieId === row.movieId &&
          (existing.providerSessionId ?? "") ===
            (row.providerSessionId ?? "") &&
          new Date(existing.dateTime).getTime() ===
            new Date(row.dateTime).getTime(),
      )
    )
      continue;
    const stored = {
      ...row,
      providerSessionId: row.providerSessionId ?? "",
      id:
        Math.max(0, ...storedShowings.map((existing) => existing.id ?? 0)) + 1,
      isListed: row.isListed ?? true,
    };
    storedShowings.push(stored);
    createdShowings.push(stored);
    count++;
  }
  return { count };
};
const findShowings = async (params: {
  where: {
    id?: { in: number[] };
    cinemaId?: number;
    dateTime?: { in: Date[] };
    OR?: { cinemaId: number; dateTime: Date | string }[];
  };
}) => {
  const { id, ...where } = params.where;
  return storedShowings
    .filter(
      (row) => (!id || id.in.includes(row.id!)) && matchesShowing(row, where),
    )
    .map((row) => ({
      ...row,
      movie: {
        tmdbMovieId:
          existingMovies.find((movie) => movie.id === row.movieId)
            ?.tmdbMovieId ?? null,
      },
    }));
};

const replacementTransaction = {
  $queryRaw: mock(async () => []),
  $executeRaw: mock(
    async (_query: TemplateStringsArray, serialized: string) => {
      const incoming = JSON.parse(
        serialized,
      ) as Prisma.ShowingCreateManyInput[];
      for (const row of incoming) {
        await updateShowings({
          where: {
            cinemaId: row.cinemaId,
            movieId: row.movieId,
            dateTime: row.dateTime,
            providerSessionId: row.providerSessionId,
          },
          data: {
            ...row,
            dateTime: new Date(row.dateTime),
            matchEvaluatedAt: row.matchEvaluatedAt
              ? new Date(row.matchEvaluatedAt)
              : null,
            isListed: true,
          },
        });
      }
      return incoming.length;
    },
  ),
  showing: {
    findMany: mock(findShowings),
    deleteMany: mock(deleteShowings),
    updateMany: mock(updateShowings),
    createMany: mock(createShowings),
  },
  cinema: {
    count: mock(
      async (params: { where: { id: { in: number[] } } }) =>
        params.where.id.in.length,
    ),
    findMany: mock(async (params?: { where?: { id?: { in: number[] } } }) =>
      [
        {
          id: 42,
          yorckCinemaId: "1001",
          yorckCinemaSlug: "delphi-lux",
          cinetixxCinemaId: null,
          cineprogBaseUrl: null,
          dolphinHost: null,
          uciCinemaId: null,
          uciCinemaSlug: null,
          dieselKinoSlug: null,
          starMovieSlug: null,
          megaplexSlug: null,
        },
        ...[...storedMappings].map(([id, cinemaId]) => ({
          id,
          cinemaxxVueCinemasMetadata: { cinemaId },
        })),
        ...providerCinemas,
      ].filter(
        (cinema) =>
          !params?.where?.id || params.where.id.in.includes(cinema.id),
      ),
    ),
    updateMany: mock(async (_params: Prisma.CinemaUpdateManyArgs) => ({
      count: 1,
    })),
    update: mock(
      async (params: {
        where: { id: number };
        data: {
          cinemaxxVueCinemasMetadata: {
            upsert: { update: { cinemaId: number } };
          };
        };
      }) => {
        storedMappings.set(
          params.where.id,
          params.data.cinemaxxVueCinemasMetadata.upsert.update.cinemaId,
        );
        return {};
      },
    ),
  },
};

const db = {
  $queryRaw: async () => [...cachedShowings, ...storedShowings],
  $transaction: mock(
    async (
      callback: (tx: typeof replacementTransaction) => Promise<unknown>,
    ) => {
      const originalRows = structuredClone(storedShowings);
      const originalMappings = new Map(storedMappings);
      const originalCreatedCount = createdShowings.length;
      try {
        return await callback(replacementTransaction);
      } catch (error) {
        storedShowings = originalRows;
        storedMappings.clear();
        for (const [id, mapping] of originalMappings)
          storedMappings.set(id, mapping);
        createdShowings.splice(originalCreatedCount);
        throw error;
      }
    },
  ),
  movie: {
    findMany: mock(async () => existingMovies),
    upsert: mock(
      async (params: {
        create: Omit<(typeof existingMovies)[number], "id">;
      }) => {
        upsertedMovies.push(params.create);
        let movie = existingMovies.find(
          (row) => row.canonicalKey === params.create.canonicalKey,
        );
        if (!movie) {
          let id = 1;
          while (existingMovies.some((row) => row.id === id)) id++;
          movie = { ...params.create, id };
          existingMovies.push(movie);
        }
        return { id: movie.id, canonicalKey: movie.canonicalKey };
      },
    ),
  },
  tmdbMetadata: {
    findMany: mock(async (params: { where: { tmdbId: { in: number[] } } }) =>
      params.where.tmdbId.in
        .filter((tmdbId) => storedTmdbMetadataIds.has(tmdbId))
        .map((tmdbId) => ({ tmdbId })),
    ),
  },
  showing: {
    findMany: mock(findShowings),
    updateMany: mock(updateShowings),
    createMany: mock(createShowings),
    deleteMany: mock(deleteShowings),
  },
  cinema: { findMany: mock(async () => providerCinemas) },
};

mock.module("@waslaeuftin/db/client", () => ({ db }));
mock.module("@waslaeuftin/env", () => ({
  env: {
    S3_ENDPOINT: "http://localhost:7070",
    S3_FORCE_PATH_STYLE: true,
    S3_ACCESS_KEY_ID: "test",
    S3_SECRET_ACCESS_KEY: "test",
    S3_REGION: "test",
    S3_BUCKET: "test",
    S3_MOVIE_COVERS_PREFIX: "movie-covers",
    TMDB_MIN_CONFIDENCE_SCORE: 0.68,
  },
}));
mock.module("@waslaeuftin/helpers/fileStorage/createS3Client", () => ({
  createS3Client: mock(() => ({})),
}));
mock.module("@waslaeuftin/helpers/tmdb/fetchTmdbMovieDetails", () => ({
  fetchTmdbMovieDetails: mock(async (tmdbMovieId: number) => {
    if (fetchTmdbMovieDetailsError) {
      throw fetchTmdbMovieDetailsError;
    }

    return {
      id: tmdbMovieId,
      title: "TMDB Title",
      original_title: "TMDB Title",
      original_language: "de",
      overview: null,
      tagline: null,
      poster_path: null,
      backdrop_path: null,
      release_date: null,
      runtime: null,
      budget: 0,
      revenue: 0,
      popularity: 0,
      vote_average: 0,
      vote_count: 0,
      status: "Released",
      adult: false,
      video: false,
      homepage: null,
      imdb_id: null,
      genres: [],
    };
  }),
}));
mock.module("@waslaeuftin/helpers/fileStorage/upsertTmdbMetadata", () => ({
  upsertTmdbMetadata: mock(async () => undefined),
}));
mock.module("@waslaeuftin/helpers/fileStorage/uploadTmdbPosterToS3", () => ({
  uploadTmdbPosterToS3: mock(async () => ({
    publicUrl: "https://example.test/poster.jpg",
    objectKey: "movie-covers/poster.jpg",
  })),
}));

describe("resolveAndPersistCatalog", () => {
  let restoreMatcher: () => void;
  beforeEach(async () => {
    const { TmdbMovieMatcher } =
      await import("@waslaeuftin/helpers/tmdb/TmdbMovieMatcher");
    const spy = spyOn(
      TmdbMovieMatcher.prototype,
      "evaluate",
    ).mockImplementation(async (title, evidence) => {
      if (evaluationError) throw evaluationError;
      const sourceError = evaluationErrorsByTitle.get(title);
      if (sourceError) throw sourceError;
      const year =
        evidence?.productionYear ?? Number(title.match(/\((\d{4})\)/)?.[1]);
      const candidate = acceptedCandidatesByYear.get(year) ?? acceptedCandidate;
      return {
        requestedTitle: title,
        normalizedTitle: title,
        threshold: 0.68,
        bestCandidate: null,
        decisionReason: candidate ? "matched" : "insufficient-evidence",
        acceptedCandidate: candidate
          ? {
              ...candidate,
              originalTitle: candidate.title,
              releaseDate: null,
              popularity: 0,
              sourceQuery: title,
            }
          : null,
      };
    });
    restoreMatcher = () => spy.mockRestore();
  });
  afterEach(() => {
    restoreMatcher();
    upsertedMovies.length = 0;
    createdShowings.length = 0;
    storedShowings = [];
    existingMovies = [];
    storedTmdbMetadataIds = new Set<number>();
    acceptedCandidate = null;
    fetchTmdbMovieDetailsError = null;
    evaluationError = null;
    evaluationErrorsByTitle.clear();
    acceptedCandidatesByYear.clear();
    cachedShowings = [];
    storedMappings.clear();
    providerCinemas = [];
    db.movie.findMany.mockClear();
    db.movie.upsert.mockClear();
    db.tmdbMetadata.findMany.mockClear();
    db.showing.createMany.mockClear();
    db.showing.updateMany.mockClear();
    db.$transaction.mockClear();
  });

  test("retains past screenings and stores source text separately from the shared normalized title", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    await resolveAndPersistCatalog([
      {
        movies: [],
        showings: [
          {
            cinemaId: 10,
            movieName: "Historic *Movie*",
            dateTime: new Date("2000-01-01T18:00:00Z"),
          },
        ],
      },
    ]);
    const historic = structuredClone(storedShowings[0]);
    const raw = "  *The   Matrix (OV)* | CinemaxX  ";
    await resolveAndPersistCatalog([
      {
        movies: [],
        showings: [
          {
            cinemaId: 10,
            movieName: raw,
            dateTime: new Date("2099-12-01T18:00:00Z"),
          },
        ],
      },
    ]);
    expect(storedShowings).toHaveLength(2);
    expect(storedShowings[0]).toEqual(historic);
    expect(storedShowings[1]).toMatchObject({
      rawMovieName: raw,
      showingAdditionalData: ["OV"],
      isListed: true,
    });
    expect(existingMovies[1]).toMatchObject({ normalizedTitle: "The Matrix" });
  });

  test.each(["HTTP failure", "new accepted identity"])(
    "preserves withdrawn slots when they reappear: %s",
    async (scenario) => {
      const { resolveAndPersistCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
      const catalog = {
        provider: "TestProvider",
        movies: [],
        showings: [
          {
            cinemaId: 10,
            providerFilmId: "film-a",
            movieName: "Vaterland",
            dateTime: new Date("2099-12-01T18:00:00Z"),
          },
        ],
      };
      await resolveAndPersistCatalog([catalog]);
      const originalId = storedShowings[0]!.id;
      storedShowings[0]!.isListed = false;
      storedShowings[0]!.matcherVersion = null;
      storedShowings[0]!.matchEvaluatedAt = null;
      if (scenario === "HTTP failure") {
        evaluationError = new Error("TMDB temporarily unavailable");
      } else {
        acceptedCandidate = {
          tmdbMovieId: 902,
          title: "Vaterland",
          posterPath: null,
          confidence: 0.95,
        };
        storedTmdbMetadataIds.add(902);
      }
      const result = await resolveAndPersistCatalog([catalog]);
      expect(result.heldShowings).toBe(0);
      if (scenario === "HTTP failure") {
        expect(storedShowings).toHaveLength(1);
        expect(storedShowings[0]).toMatchObject({
          id: originalId,
          isListed: true,
          matcherVersion: null,
          matchEvaluatedAt: null,
        });
      } else {
        expect(storedShowings).toHaveLength(2);
        expect(storedShowings[0]).toMatchObject({
          id: originalId,
          isListed: false,
        });
        expect(storedShowings[1]).toMatchObject({ isListed: true, movieId: 2 });
      }
    },
  );

  test.each([
    "unmatched retry",
    "legacy fallback",
    "expired positive",
    "expired positive abstention",
    "renamed provider film",
  ])(
    "holds identity changes without duplicating a screening: %s",
    async (scenario) => {
      const { resolveAndPersistCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
      const catalog = {
        provider: "TestProvider",
        movies: [],
        showings: [
          {
            cinemaId: 10,
            providerFilmId: "film-a",
            movieName: "Vaterland",
            dateTime: new Date("2099-12-01T18:00:00Z"),
          },
        ],
      };
      if (scenario === "legacy fallback") {
        existingMovies = [
          {
            id: 42,
            canonicalKey: "title:vaterland",
            name: "Vaterland",
            normalizedTitle: "Vaterland",
            tmdbMovieId: null,
            coverUrl: null,
            coverStorageKey: null,
            coverConfidence: null,
            tmdbSearchFailedOn: null,
          },
        ];
        storedShowings = [
          {
            cinemaId: 10,
            movieId: 42,
            rawMovieName: "Vaterland",
            dateTime: catalog.showings[0]!.dateTime,
            showingAdditionalData: [],
          },
        ];
      } else {
        if (scenario === "unmatched retry") {
          evaluationError = new Error("TMDB unavailable");
        } else {
          acceptedCandidate = {
            tmdbMovieId: 11248,
            title: "Vaterland",
            posterPath: "/old.jpg",
            confidence: 0.95,
          };
          storedTmdbMetadataIds.add(11248);
        }
        await resolveAndPersistCatalog([catalog]);
        storedShowings[0]!.matchEvaluatedAt = new Date(
          Date.now() - 8 * 24 * 60 * 60 * 1000,
        );
      }
      const originalMovieId = storedShowings[0]!.movieId;
      evaluationError = null;
      acceptedCandidate = {
        tmdbMovieId: 1437696,
        title: "Vaterland",
        posterPath: "/new.jpg",
        confidence: 0.95,
      };
      storedTmdbMetadataIds.add(1437696);
      if (scenario === "expired positive abstention") acceptedCandidate = null;
      if (scenario === "renamed provider film")
        catalog.showings[0]!.movieName = "Vaterland (2026)";
      const result = await resolveAndPersistCatalog([catalog]);
      expect(storedShowings).toHaveLength(1);
      expect(storedShowings[0]!.movieId).toBe(originalMovieId);
      expect(result.totalShowings).toBe(0);
      expect(result.heldShowings).toBe(1);
    },
  );

  test("holds competing identities for the same source slot within one batch", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const result = await resolveAndPersistCatalog([
      {
        movies: [],
        showings: [2003, 2013].map((productionYear) => ({
          cinemaId: 10,
          provider: "TestProvider",
          providerFilmId: "same-film",
          movieName: "Oldboy",
          evidence: { productionYear },
          dateTime: new Date("2099-12-01T18:00:00Z"),
        })),
      },
    ]);
    // Neither candidate is authoritative just because it arrived first.
    expect(storedShowings).toHaveLength(0);
    expect(result.heldShowings).toBe(2);
  });

  test("reuses both cached decisions when only provider evidence differs", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    acceptedCandidatesByYear.set(2003, {
      tmdbMovieId: 670,
      title: "Oldboy",
      posterPath: "/old.jpg",
      confidence: 0.95,
    });
    acceptedCandidatesByYear.set(2013, {
      tmdbMovieId: 87516,
      title: "Oldboy",
      posterPath: "/new.jpg",
      confidence: 0.95,
    });
    storedTmdbMetadataIds = new Set([670, 87516]);
    const catalog = {
      provider: "TestProvider",
      movies: [],
      showings: [2003, 2013].map((productionYear, index) => ({
        cinemaId: 10,
        movieName: "Oldboy",
        evidence: { productionYear },
        dateTime: new Date(`2099-12-0${index + 1}T18:00:00Z`),
      })),
    };
    await resolveAndPersistCatalog([catalog]);
    evaluationError = new Error("cached decisions must not need TMDB");
    await resolveAndPersistCatalog([catalog]);
    expect(storedShowings).toHaveLength(2);
    expect(upsertedMovies.slice(-2)).toEqual([
      expect.objectContaining({ tmdbMovieId: 670 }),
      expect.objectContaining({ tmdbMovieId: 87516 }),
    ]);
  });

  test("persists a newly fetched title when it was not already in the movie table", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");

    const result = await resolveAndPersistCatalog([
      {
        movies: [{ cinemaId: 10, name: "Brand New Provider Movie" }],
        showings: [
          {
            cinemaId: 10,
            movieName: "Brand New Provider Movie",
            dateTime: new Date("2026-06-01T18:00:00.000Z"),
            bookingUrl: "https://example.test/tickets",
            showingAdditionalData: ["OV"],
          },
        ],
      },
    ]);

    expect(result.canonicalMovies).toBe(1);
    expect(result.tmdbUnmatched).toBe(1);
    expect(upsertedMovies).toHaveLength(1);
    expect(createdShowings).toHaveLength(1);
    expect(createdShowings[0]).toMatchObject({
      cinemaId: 10,
      movieId: 1,
      rawMovieName: "Brand New Provider Movie",
      bookingUrl: "https://example.test/tickets",
      showingAdditionalData: ["OV"],
    });
  });

  test("keeps same-title provider identities separate and persists their evidence", async () => {
    acceptedCandidatesByYear.set(2003, {
      tmdbMovieId: 670,
      title: "Oldboy",
      posterPath: "/old.jpg",
      confidence: 0.93,
    });
    acceptedCandidatesByYear.set(2013, {
      tmdbMovieId: 87516,
      title: "Oldboy",
      posterPath: "/new.jpg",
      confidence: 0.93,
    });
    storedTmdbMetadataIds = new Set([670, 87516]);
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    await resolveAndPersistCatalog([
      {
        movies: [],
        showings: [2003, 2013].map((productionYear, index) => ({
          cinemaId: 10 + index,
          provider: "ComtradaCineOrder",
          providerFilmId: `oldboy-${productionYear}`,
          movieName: "Oldboy",
          evidence: { productionYear },
          dateTime: new Date("2026-12-01T18:00:00Z"),
        })),
      },
    ]);
    expect(upsertedMovies).toHaveLength(2);
    expect(upsertedMovies[0]).toMatchObject({ tmdbMovieId: 670 });
    expect(upsertedMovies[1]).toMatchObject({ tmdbMovieId: 87516 });
    expect(createdShowings[0]).toMatchObject({
      movieId: 1,
      sourceProvider: "ComtradaCineOrder",
      providerFilmId: "oldboy-2003",
      sourceEvidence: { productionYear: 2003 },
      matcherVersion: expect.any(Number),
      matchEvaluatedAt: expect.any(Date),
    });
    expect(createdShowings[1]).toMatchObject({
      movieId: 2,
      sourceEvidence: { productionYear: 2013 },
    });
  });

  test("does not merge unconfirmed same-title films across cinema/provider film identities", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    await resolveAndPersistCatalog([
      {
        movies: [],
        showings: [
          { cinemaId: 10, provider: "ComtradaCineOrder", providerFilmId: "a" },
          { cinemaId: 10, provider: "ComtradaCineOrder", providerFilmId: "b" },
          { cinemaId: 11, provider: "ComtradaCineOrder", providerFilmId: "a" },
        ].map((source) => ({
          ...source,
          movieName: "Oldboy",
          dateTime: new Date("2026-12-01T18:00:00Z"),
        })),
      },
    ]);
    expect(upsertedMovies).toHaveLength(3);
    expect(createdShowings).toEqual(
      [1, 2, 3].map((movieId) => expect.objectContaining({ movieId })),
    );
  });

  test("shares a verified posterless Cinfinity film only with identical evidence and keeps venue approvals local", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const first = {
      cinemaId: 10,
      provider: "Cinfinity",
      providerFilmId: "film-a",
      movieName: "Avengers: Doomsday",
      evidence: { runtimeMinutes: 150 },
      dateTime: new Date("2099-12-01T18:00:00Z"),
    };
    acceptedCandidate = {
      tmdbMovieId: 1003596,
      title: first.movieName,
      posterPath: null,
      confidence: 0.95,
    };
    storedTmdbMetadataIds.add(1003596);
    await resolveAndPersistCatalog([{ movies: [], showings: [first] }]);
    const donor = storedShowings[0]!;
    Object.assign(donor.matchEvaluation!, { approvedFallbackMovieId: 99 });
    // New searches abstain, so only a valid cached decision can match.
    acceptedCandidate = null;
    const result = await resolveAndPersistCatalog([
      {
        movies: [],
        showings: [
          { ...first, cinemaId: 11 },
          first,
          { ...first, cinemaId: 12, evidence: { runtimeMinutes: 92 } },
          { ...first, cinemaId: 13, providerFilmId: "film-b" },
          { ...first, cinemaId: 14, provider: "KinoHeld" },
          { ...first, cinemaId: 15, movieName: "Avengers: Endgame" },
        ],
      },
    ]);
    expect(result.tmdbMatched).toBe(2);
    const recipient = storedShowings.find((row) => row.cinemaId === 11)!;
    expect(recipient.movieId).toBe(donor.movieId);
    expect(recipient.matchEvaluatedAt).toEqual(donor.matchEvaluatedAt);
    expect(recipient.matchEvaluation).not.toHaveProperty(
      "approvedFallbackMovieId",
    );
    expect(
      storedShowings.filter((row) => row.movieId === donor.movieId),
    ).toHaveLength(2);
  });

  test("conflicting Cinfinity decisions cannot seed another cinema", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const showings = [10, 11, 12].map((cinemaId) => ({
      cinemaId,
      movieName: "Sabrina",
      provider: "Cinfinity",
      providerFilmId: "same",
      dateTime: new Date("2099-12-01T18:00:00Z"),
    }));
    for (const [index, tmdbMovieId] of [6620, 11860].entries()) {
      storedTmdbMetadataIds.add(tmdbMovieId);
      acceptedCandidate = {
        tmdbMovieId,
        title: "Sabrina",
        posterPath: null,
        confidence: 0.91,
      };
      await resolveAndPersistCatalog([
        { movies: [], showings: [showings[index]!] },
      ]);
    }
    acceptedCandidate = null;
    const result = await resolveAndPersistCatalog([{ movies: [], showings }]);
    expect(result.tmdbUnmatched).toBe(1);
    expect(new Set(storedShowings.map((row) => row.movieId)).size).toBe(3);
  });

  test.each([
    {
      name: "fresh positive",
      matched: true,
      ageHours: 167,
      versionOffset: 0,
      changedEvidence: false,
      reuse: true,
    },
    {
      name: "expired positive",
      matched: true,
      ageHours: 169,
      versionOffset: 0,
      changedEvidence: false,
      reuse: false,
    },
    {
      name: "fresh abstention",
      matched: false,
      ageHours: 23,
      versionOffset: 0,
      changedEvidence: false,
      reuse: true,
    },
    {
      name: "expired abstention",
      matched: false,
      ageHours: 25,
      versionOffset: 0,
      changedEvidence: false,
      reuse: false,
    },
    {
      name: "previous matcher version",
      matched: true,
      ageHours: 1,
      versionOffset: -1,
      changedEvidence: false,
      reuse: false,
    },
    {
      name: "changed provider evidence",
      matched: true,
      ageHours: 1,
      versionOffset: 0,
      changedEvidence: true,
      reuse: false,
    },
    {
      name: "newly advertised extended edition",
      matched: true,
      ageHours: 1,
      versionOffset: 0,
      changedEvidence: "edition",
      reuse: false,
    },
    {
      name: "new provider trailer evidence after abstention",
      matched: false,
      ageHours: 1,
      versionOffset: 0,
      changedEvidence: "trailers",
      reuse: false,
    },
    {
      name: "new linked director claim after abstention",
      matched: false,
      ageHours: 1,
      versionOffset: 0,
      changedEvidence: "directors",
      reuse: false,
    },
    {
      name: "new German theatrical date after abstention",
      matched: false,
      ageHours: 1,
      versionOffset: 0,
      changedEvidence: "theatrical-date",
      reuse: false,
    },
    {
      name: "new source-backed official title alias after abstention",
      matched: false,
      ageHours: 1,
      versionOffset: 0,
      changedEvidence: "official-title",
      reuse: false,
    },
  ])(
    "revalidates source decisions: $name",
    async ({ matched, ageHours, versionOffset, changedEvidence, reuse }) => {
      const { MOVIE_MATCHER_VERSION } =
        await import("@waslaeuftin/helpers/tmdb/TmdbMovieMatcher");
      const { resolveAndPersistCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
      const evaluatedAt = new Date(Date.now() - ageHours * 60 * 60 * 1000);
      existingMovies = [
        {
          id: 42,
          canonicalKey: matched ? "tmdb:11248" : "source:unconfirmed",
          name: "Vaterland",
          normalizedTitle: "Vaterland",
          tmdbMovieId: matched ? 11248 : null,
          coverUrl: matched ? "https://example.test/old.jpg" : null,
          coverStorageKey: null,
          coverConfidence: null,
          tmdbSearchFailedOn: null,
        },
      ];
      const candidate = {
        tmdbMovieId: 11248,
        title: "Vaterland",
        originalTitle: "Vaterland",
        posterPath: "/old.jpg",
        releaseDate: "1994-01-01",
        popularity: 0,
        confidence: 0.9,
        sourceQuery: "Vaterland",
      };
      cachedShowings = [
        {
          cinemaId: 10,
          movieId: 42,
          rawMovieName: "Vaterland",
          sourceProvider: "TestProvider",
          providerFilmId: "film-a",
          sourceEvidence: {},
          matcherVersion: MOVIE_MATCHER_VERSION + versionOffset,
          matchEvaluatedAt: evaluatedAt,
          matchEvaluation: {
            requestedTitle: "Vaterland",
            normalizedTitle: "vaterland",
            threshold: 0.68,
            bestCandidate: matched ? candidate : null,
            acceptedCandidate: matched ? candidate : null,
          },
        },
      ];
      storedTmdbMetadataIds = new Set([11248, 1437696]);
      acceptedCandidate = {
        tmdbMovieId: 1437696,
        title: "Vaterland",
        posterPath: "/current.jpg",
        confidence: 0.95,
      };
      const evidence =
        changedEvidence === "edition"
          ? { edition: "extended" as const }
          : changedEvidence === "trailers"
            ? { youtubeTrailerIds: ["aHw4PuLCUIc"] }
            : changedEvidence === "directors"
              ? { directorAlternatives: ["A Verified Director"] }
              : changedEvidence === "theatrical-date"
                ? { germanTheatricalReleaseDate: "2026-10-22" }
                : changedEvidence === "official-title"
                  ? {
                      officialTitleAliases: [
                        {
                          title: "Vaterland",
                          originalTitle: "Ojczyzna",
                          director: "A Verified Director",
                          productionYear: 2026,
                          runtimeMinutes: 81,
                          sourceUrl:
                            "https://www.cinema-italia.net/filme.php?selectedfilm=3",
                        },
                      ],
                    }
                  : changedEvidence
                    ? { productionYear: 2026 }
                    : {};
      await resolveAndPersistCatalog([
        {
          provider: "TestProvider",
          movies: [
            {
              cinemaId: 10,
              providerFilmId: "film-a",
              name: "Vaterland",
              evidence,
            },
          ],
          showings: [
            {
              cinemaId: 10,
              movieName: "Vaterland",
              dateTime: new Date("2026-12-01T18:00:00Z"),
            },
          ],
        },
      ]);
      expect(upsertedMovies[0]).toMatchObject({
        tmdbMovieId: reuse ? (matched ? 11248 : null) : 1437696,
      });
      expect(createdShowings[0]).toMatchObject({
        sourceProvider: "TestProvider",
        providerFilmId: "film-a",
        sourceEvidence: evidence,
        matcherVersion: MOVIE_MATCHER_VERSION,
        matchEvaluatedAt: reuse ? evaluatedAt : expect.any(Date),
      });
    },
  );

  test("does not stamp an API failure as a fresh unmatched decision", async () => {
    evaluationError = new Error("TMDB unavailable");
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    await resolveAndPersistCatalog([
      {
        movies: [],
        showings: [
          {
            cinemaId: 10,
            movieName: "Oldboy",
            dateTime: new Date("2026-12-01T18:00:00Z"),
          },
        ],
      },
    ]);
    expect(createdShowings[0]).toMatchObject({
      matcherVersion: null,
      matchEvaluatedAt: null,
    });
  });

  test("preserves unknown Sneak identities and persists canonical Sneak/language metadata", async () => {
    acceptedCandidate = {
      tmdbMovieId: 1187059,
      title: "Sneak Over",
      posterPath: "/wrong-film.jpg",
      confidence: 0.95,
    };
    existingMovies = [
      {
        id: 42,
        canonicalKey: "tmdb:611912",
        name: "The Original",
        normalizedTitle: "The Original",
        tmdbMovieId: 611912,
        coverUrl: "https://example.test/wrong.jpg",
        coverStorageKey: "wrong.jpg",
        coverConfidence: 1,
        tmdbSearchFailedOn: null,
      },
    ];
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const titles = [
      "The Original Sneak",
      "CineSneak - Die Überraschungspreview",
      "OV-Sneak",
      "SNEAK ORIGINAL OV/OmU",
      "Sneak_nov + Filmquiz",
      "Sneak Preview (2024)",
    ];
    await resolveAndPersistCatalog([
      {
        movies: [],
        showings: titles.map((movieName, index) => ({
          cinemaId: 10,
          movieName,
          dateTime: new Date(`2026-10-${11 + index}T18:00:00Z`),
          showingAdditionalData: ["Saal 1"],
        })),
      },
    ]);
    expect(upsertedMovies).toHaveLength(titles.length);
    for (const [index, title] of titles.entries()) {
      expect(upsertedMovies[index]).toMatchObject({
        name: title,
        tmdbMovieId: null,
      });
      expect(createdShowings[index]).toMatchObject({
        rawMovieName: title,
        showingAdditionalData: expect.arrayContaining(["Saal 1", "Sneak"]),
      });
    }
    expect(createdShowings[0]).toMatchObject({
      showingAdditionalData: ["Saal 1", "Sneak", "OV"],
    });
    expect(createdShowings[3]).toMatchObject({
      showingAdditionalData: ["Saal 1", "Sneak", "OV", "OmU"],
    });
  });

  test("does not collapse different event seasons into a cached old recording", async () => {
    existingMovies = [
      {
        id: 42,
        canonicalKey: "tmdb:198469",
        name: "Otello",
        normalizedTitle: "Otello",
        tmdbMovieId: 198469,
        coverUrl: "https://example.test/old.jpg",
        coverStorageKey: "old.jpg",
        coverConfidence: 1,
        tmdbSearchFailedOn: null,
      },
    ];
    storedTmdbMetadataIds.add(198469);
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const titles = ["MET 2025/26: Otello", "MET 2026/27: Otello"];
    await resolveAndPersistCatalog([
      {
        movies: [],
        showings: titles.map((movieName, index) => ({
          cinemaId: 10,
          movieName,
          dateTime: new Date(`2026-10-${11 + index}T18:00:00Z`),
        })),
      },
    ]);
    expect(upsertedMovies).toEqual(
      titles.map((name) =>
        expect.objectContaining({ name, tmdbMovieId: null }),
      ),
    );
    expect(createdShowings[0]).toMatchObject({ movieId: 1 });
    expect(createdShowings[1]).toMatchObject({ movieId: 2 });
  });

  test("does not reuse a cached title-only film for an explicitly different release year", async () => {
    existingMovies = [
      {
        id: 42,
        canonicalKey: "tmdb:11248",
        name: "Vaterland",
        normalizedTitle: "Vaterland",
        tmdbMovieId: 11248,
        coverUrl: "https://example.test/old.jpg",
        coverStorageKey: "old.jpg",
        coverConfidence: 1,
        tmdbSearchFailedOn: null,
      },
    ];
    storedTmdbMetadataIds.add(11248);
    storedTmdbMetadataIds.add(1437696);
    acceptedCandidatesByYear.set(2026, {
      tmdbMovieId: 1437696,
      title: "Vaterland",
      posterPath: "/current.jpg",
      confidence: 0.95,
    });
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");

    await resolveAndPersistCatalog([
      {
        movies: [
          { cinemaId: 10, name: "Vaterland" },
          { cinemaId: 10, name: "Vaterland (2026)" },
        ],
        showings: ["Vaterland", "Vaterland (2026)"].map((movieName, index) => ({
          cinemaId: 10,
          movieName,
          dateTime: new Date(`2026-10-${11 + index}T18:00:00Z`),
        })),
      },
    ]);

    expect(upsertedMovies[1]).toMatchObject({
      tmdbMovieId: 1437696,
      normalizedTitle: "Vaterland (2026)",
    });
    expect(createdShowings[0]).toMatchObject({
      movieId: 1,
      rawMovieName: "Vaterland",
    });
    expect(createdShowings[1]).toMatchObject({
      movieId: 2,
      rawMovieName: "Vaterland (2026)",
    });
  });

  test("keeps separate release years when no TMDB match is available", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    await resolveAndPersistCatalog([
      {
        movies: [],
        showings: ["Vaterland (1994)", "Vaterland (2026)"].map(
          (movieName, index) => ({
            cinemaId: 10,
            movieName,
            dateTime: new Date(`2026-10-${11 + index}T18:00:00Z`),
          }),
        ),
      },
    ]);

    expect(upsertedMovies).toEqual([
      expect.objectContaining({ name: "Vaterland (1994)", tmdbMovieId: null }),
      expect.objectContaining({ name: "Vaterland (2026)", tmdbMovieId: null }),
    ]);
    expect(createdShowings[0]).toMatchObject({ movieId: 1 });
    expect(createdShowings[1]).toMatchObject({ movieId: 2 });
  });

  test("does not write a TMDB foreign key when metadata persistence fails", async () => {
    acceptedCandidate = {
      tmdbMovieId: 12345,
      title: "Matched TMDB Movie",
      posterPath: null,
      confidence: 0.93,
    };
    fetchTmdbMovieDetailsError = new Error("TMDB details unavailable");

    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");

    const result = await resolveAndPersistCatalog([
      {
        movies: [{ cinemaId: 10, name: "Provider Movie" }],
        showings: [
          {
            cinemaId: 10,
            movieName: "Provider Movie",
            dateTime: new Date("2026-06-01T18:00:00.000Z"),
            bookingUrl: "https://example.test/tickets",
            showingAdditionalData: [],
          },
        ],
      },
    ]);

    expect(result.tmdbMatched).toBe(1);
    expect(upsertedMovies).toHaveLength(1);
    expect(upsertedMovies[0]).toMatchObject({
      canonicalKey: "tmdb:12345",
      name: "Matched TMDB Movie",
      tmdbMovieId: null,
    });
    expect(createdShowings).toHaveLength(1);
  });

  test("does not keep an existing TMDB foreign key when the metadata row is missing", async () => {
    existingMovies = [
      {
        id: 42,
        canonicalKey: "tmdb:67890",
        name: "Existing Movie",
        normalizedTitle: "Existing Movie",
        tmdbMovieId: 67890,
        coverUrl: "https://example.test/poster.jpg",
        coverStorageKey: "movie-covers/existing.jpg",
        coverConfidence: 0.8,
        tmdbSearchFailedOn: null,
      },
    ];
    const { MOVIE_MATCHER_VERSION } =
      await import("@waslaeuftin/helpers/tmdb/TmdbMovieMatcher");
    cachedShowings = [
      {
        cinemaId: 10,
        movieId: 42,
        rawMovieName: "Existing Movie",
        sourceProvider: "unknown",
        providerFilmId: null,
        sourceEvidence: {},
        matcherVersion: MOVIE_MATCHER_VERSION,
        matchEvaluatedAt: new Date(),
        matchEvaluation: {
          requestedTitle: "Existing Movie",
          normalizedTitle: "existing movie",
          threshold: 0.68,
          bestCandidate: null,
          acceptedCandidate: {
            tmdbMovieId: 67890,
            title: "Existing Movie",
            originalTitle: "Existing Movie",
            posterPath: "/old.jpg",
            releaseDate: "2003-01-01",
            popularity: 0,
            confidence: 0.8,
            sourceQuery: "Existing Movie",
          },
        },
      },
    ];

    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");

    await resolveAndPersistCatalog([
      {
        movies: [{ cinemaId: 10, name: "Existing Movie" }],
        showings: [
          {
            cinemaId: 10,
            movieName: "Existing Movie",
            dateTime: new Date("2026-06-01T18:00:00.000Z"),
            bookingUrl: null,
            showingAdditionalData: [],
          },
        ],
      },
    ]);

    expect(db.tmdbMetadata.findMany).toHaveBeenCalledWith({
      where: { tmdbId: { in: [67890] } },
      select: { tmdbId: true },
    });
    expect(upsertedMovies).toHaveLength(1);
    expect(upsertedMovies[0]).toMatchObject({
      canonicalKey: "tmdb:67890",
      tmdbMovieId: null,
    });
  });
  test("native refresh preserves simultaneous sessions, rich provenance and removed-session history", async () => {
    const { nativeCinemaSourceKey } =
      await import("@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders");
    const { persistNativeCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistNativeCatalog");
    const movie = {
      cinemaId: 42,
      name: "Native Film",
      provider: "Yorck",
      providerFilmId: "HO123",
      evidence: { tmdbId: 123, originalTitle: "Original Film" },
      sourceMetadata: { tmdbId: 123, synopsis: "Native synopsis" },
    };
    const first = {
      cinemaId: 42,
      movieName: movie.name,
      provider: "Yorck",
      providerFilmId: movie.providerFilmId,
      providerSessionId: "1001-81",
      dateTime: new Date("2099-12-01T18:00:00Z"),
      showingAdditionalData: ["Room B", "OmeU"],
      sourceMetadata: { screen: "B", seatsAvailable: 51 },
    };
    const second = {
      ...first,
      providerSessionId: "1001-82",
      showingAdditionalData: ["Room C"],
      sourceMetadata: { screen: "C", seatsAvailable: 12 },
    };
    const catalog = {
      provider: "Yorck",
      fetchedCinemaIds: [42],
      completeCinemaPrograms: [{ cinemaId: 42, from: new Date() }],
      cinemaSourceKeys: {
        42: nativeCinemaSourceKey({
          yorckCinemaId: "1001",
          yorckCinemaSlug: "delphi-lux",
        } as Cinema),
      },
      movies: [movie],
      showings: [first, second],
    };
    const result = await persistNativeCatalog([catalog]);
    expect(result.totalShowings).toBe(2);
    expect(storedShowings).toHaveLength(2);
    expect(storedShowings[0]).toMatchObject({
      providerSessionId: "1001-81",
      sourceEvidence: movie.evidence,
      sourceMetadata: {
        movie: movie.sourceMetadata,
        showing: first.sourceMetadata,
      },
    });
    const ids = storedShowings.map((row) => row.id);
    await persistNativeCatalog([
      {
        ...catalog,
        showings: [
          { ...first, sourceMetadata: { screen: "B", seatsAvailable: 49 } },
        ],
      },
    ]);
    expect(storedShowings.map((row) => row.id)).toEqual(ids);
    expect(storedShowings[0]).toMatchObject({
      isListed: true,
      sourceMetadata: { showing: { screen: "B", seatsAvailable: 49 } },
    });
    expect(storedShowings[1]).toMatchObject({
      isListed: false,
      showingAdditionalData: ["Room C"],
      sourceMetadata: { showing: { screen: "C", seatsAvailable: 12 } },
    });
    await persistNativeCatalog([catalog]);
    expect(storedShowings.map((row) => row.id)).toEqual(ids);
    expect(storedShowings.every((row) => row.isListed)).toBe(true);

    const previous = structuredClone(storedShowings);
    replacementTransaction.showing.createMany.mockImplementationOnce(() =>
      Promise.reject(new Error("native insert failed")),
    );
    await expect(
      persistNativeCatalog([{ ...catalog, showings: [first] }]),
    ).rejects.toThrow("native insert failed");
    expect(storedShowings).toEqual(previous);
    await expect(
      persistNativeCatalog([{ ...catalog, showings: [] }]),
    ).rejects.toThrow("empty");
    expect(storedShowings).toEqual(previous);
  });

  test("a large native refresh keeps the cinemas saved before a later failure", async () => {
    const { nativeCinemaSourceKey } =
      await import("@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders");
    const { persistNativeCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistNativeCatalog");
    providerCinemas = Array.from(
      { length: 51 },
      (_, index) =>
        ({
          id: 1000 + index,
          yorckCinemaId: String(2000 + index),
          yorckCinemaSlug: `venue-${index}`,
        }) as Cinema,
    );
    const ids = providerCinemas.map(({ id }) => id);
    replacementTransaction.showing.createMany
      .mockImplementationOnce(createShowings)
      .mockImplementationOnce(() => Promise.reject(new Error("Save failed")));
    await expect(
      persistNativeCatalog([
        {
          provider: "Yorck",
          fetchedCinemaIds: ids,
          cinemaSourceKeys: Object.fromEntries(
            providerCinemas.map((cinema) => [
              cinema.id,
              nativeCinemaSourceKey(cinema),
            ]),
          ),
          movies: [],
          showings: ids.map((cinemaId) => ({
            cinemaId,
            movieName: "Film",
            provider: "Yorck",
            providerFilmId: "film",
            providerSessionId: `session-${cinemaId}`,
            dateTime: new Date("2099-12-01T18:00:00Z"),
          })),
        },
      ]),
    ).rejects.toThrow("Save failed");
    expect(storedShowings.map((row) => row.cinemaId)).toEqual(ids.slice(0, 50));
  });

  test("native refresh rejects duplicate session identities and changed provider ownership", async () => {
    const { persistNativeCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistNativeCatalog");
    const showing = {
      cinemaId: 42,
      movieName: "Film",
      provider: "Cinetixx",
      providerFilmId: "movie:123",
      providerSessionId: "9001",
      dateTime: new Date("2099-12-01T18:00:00Z"),
    };
    const catalog = {
      provider: "Cinetixx",
      fetchedCinemaIds: [42],
      movies: [],
      showings: [showing],
    };
    await expect(
      persistNativeCatalog([{ ...catalog, showings: [showing, showing] }]),
    ).rejects.toThrow("Duplicate native session");
    replacementTransaction.cinema.findMany.mockImplementationOnce(
      async () => [],
    );
    await expect(persistNativeCatalog([catalog])).rejects.toThrow(
      "mapping changed",
    );
    expect(storedShowings).toEqual([]);
    // Remaining with the same provider is not enough: venue A must not replace venue B.
    await expect(
      persistNativeCatalog([
        {
          ...catalog,
          provider: "Yorck",
          cinemaSourceKeys: {
            42: JSON.stringify(["1002", "babylon", null, null, null, null]),
          },
          showings: [{ ...showing, provider: "Yorck" }],
        },
      ]),
    ).rejects.toThrow("mapping changed");
    expect(storedShowings).toEqual([]);
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    replacementTransaction.cinema.count.mockImplementationOnce(async () => 0);
    await expect(
      resolveAndPersistCatalog([
        {
          movies: [],
          showings: [
            { ...showing, provider: "KinoHeld", providerSessionId: undefined },
          ],
        },
      ]),
    ).rejects.toThrow("switched to a native provider");
    expect(storedShowings).toEqual([]);
  });

  test("refreshes Cinemaxx listings without losing historical, withdrawn or other-cinema screenings", async () => {
    const { persistCinemaxxVueCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistCinemaxxVueCatalog");
    const mappings = [{ id: 1490, providerCinemaId: 1931 }];
    storedMappings.set(1490, 1931);
    const catalogFor = (
      showings: ProviderCatalog["showings"],
    ): ProviderCatalog => ({
      provider: "CinemaxxVue",
      fetchedCinemaIds: [1490],
      cinemaSourceKeys: { 1490: "1931" },
      completeCinemaPrograms: [{ cinemaId: 1490, from: new Date() }],
      movies: [],
      showings,
    });
    const current = {
      cinemaId: 1490,
      movieName: "  *Direct   Movie (OV)* | CinemaxX  ",
      provider: "CinemaxxVue",
      providerSessionId: "session-1",
      dateTime: new Date("2099-12-01T18:00:00Z"),
      bookingUrl: "https://www.cinemaxx.de/new-booking",
    };
    const duplicateSlot = {
      ...current,
      providerSessionId: "session-2",
      bookingUrl: "https://www.cinemaxx.de/second-room",
      showingAdditionalData: ["Saal 2"],
    };
    const withdrawn = {
      cinemaId: 1490,
      movieName: "Withdrawn Movie",
      provider: "CinemaxxVue",
      providerSessionId: "session-3",
      dateTime: new Date("2099-12-02T18:00:00Z"),
    };
    const result = await persistCinemaxxVueCatalog(
      [catalogFor([current, duplicateSlot, duplicateSlot, withdrawn])],
      mappings,
    );
    expect(result.totalShowings).toBe(3);
    const currentId = storedShowings[0]!.id;
    const withdrawnId = storedShowings[2]!.id;
    storedShowings[0]!.bookingUrl = "https://www.cinemaxx.de/old-booking";
    const historic = {
      ...storedShowings[0]!,
      id: 101,
      dateTime: new Date("2000-01-01T18:00:00Z"),
    };
    const otherCinema = { ...storedShowings[0]!, id: 102, cinemaId: 1491 };
    storedShowings.push(historic, otherCinema);
    const untouched = structuredClone([historic, otherCinema]);

    const refreshed = await persistCinemaxxVueCatalog(
      [catalogFor([current, duplicateSlot])],
      mappings,
    );
    expect(refreshed.totalShowings).toBe(0);
    expect(storedShowings).toHaveLength(5);
    expect(storedShowings[0]).toMatchObject({
      id: currentId,
      isListed: true,
      rawMovieName: current.movieName,
      bookingUrl: current.bookingUrl,
      showingAdditionalData: ["OV"],
    });
    expect(storedShowings[2]).toMatchObject({
      id: withdrawnId,
      isListed: false,
      rawMovieName: withdrawn.movieName,
    });
    expect(storedShowings.slice(3)).toEqual(untouched);
    expect(storedMappings.get(1490)).toBe(1931);

    await persistCinemaxxVueCatalog(
      [catalogFor([current, withdrawn])],
      mappings,
    );
    expect(storedShowings).toHaveLength(5);
    expect(storedShowings[1]).toMatchObject({
      providerSessionId: "session-2",
      isListed: false,
    });
    expect(storedShowings[2]).toMatchObject({
      id: withdrawnId,
      isListed: true,
    });
    expect(storedShowings.slice(3)).toEqual(untouched);
  });

  test("refuses empty direct catalogs before touching stored sources or showings", async () => {
    const { persistCinemaxxVueCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistCinemaxxVueCatalog");
    const noCinemas = await persistCinemaxxVueCatalog([], []);
    expect(noCinemas.totalShowings).toBe(0);
    const calls = db.$transaction.mock.calls.length;
    await expect(
      persistCinemaxxVueCatalog(
        [{ movies: [], showings: [] }],
        [{ id: 1490, providerCinemaId: 1931 }],
      ),
    ).rejects.toThrow("empty");
    expect(db.$transaction.mock.calls.length).toBe(calls);
  });

  test("CinemaxX refuses a stale fetched mapping and never rewrites configuration on refresh", async () => {
    const { persistCinemaxxVueCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistCinemaxxVueCatalog");
    storedMappings.set(1490, 999);
    const previousWrites =
      replacementTransaction.cinema.update.mock.calls.length;
    await expect(
      persistCinemaxxVueCatalog(
        [
          {
            provider: "CinemaxxVue",
            fetchedCinemaIds: [1490],
            cinemaSourceKeys: { 1490: "101" },
            completeCinemaPrograms: [{ cinemaId: 1490, from: new Date() }],
            movies: [],
            showings: [],
          },
        ],
        [{ id: 1490, providerCinemaId: 101 }],
      ),
    ).rejects.toThrow("mapping changed");
    expect(storedMappings.get(1490)).toBe(999);
    expect(replacementTransaction.cinema.update.mock.calls.length).toBe(
      previousWrites,
    );
    expect(storedShowings).toHaveLength(0);
  });

  const standardCatalog = (): ProviderCatalog => {
    const cinema = { id: 10, cineStarCinemaId: 101 } as Cinema;
    providerCinemas = [cinema];
    return {
      provider: "CineStar",
      fetchedCinemaIds: [10],
      cinemaSourceKeys: { 10: providerSourceKey("CineStar", cinema) },
      completeCinemaPrograms: [
        {
          cinemaId: 10,
          from: new Date("2099-12-01T00:00:00Z"),
          to: new Date("2099-12-03T00:00:00Z"),
        },
      ],
      movies: [],
      showings: [
        {
          cinemaId: 10,
          provider: "CineStar",
          providerFilmId: "film-a",
          providerSessionId: "session-a",
          movieName: "Film",
          dateTime: new Date("2099-12-01T18:00:00Z"),
          bookingUrl: "https://example.test/old",
        },
        {
          cinemaId: 10,
          provider: "CineStar",
          providerFilmId: "film-a",
          providerSessionId: "session-b",
          movieName: "Film",
          dateTime: new Date("2099-12-01T18:00:00Z"),
          bookingUrl: "https://example.test/second",
        },
      ],
    };
  };

  test.each([
    "legacy",
    "same session",
    "lost sessions",
    "changed session",
    "changed film ID",
  ])(
    "protects %s conflicts but imports an independent time",
    async (scenario) => {
      const { persistProviderShowings } =
        await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
      const catalog = standardCatalog();
      const original = catalog.showings.map((s) => ({
        cinemaId: 10,
        sourceProvider: catalog.provider,
        rawMovieName: s.movieName,
        providerFilmId: s.providerFilmId,
        movieId: 4,
        dateTime: s.dateTime,
        providerSessionId: s.providerSessionId,
        bookingUrl: s.bookingUrl,
        showingAdditionalData: [],
      }));
      storedShowings =
        scenario === "lost sessions"
          ? original
          : [
              {
                ...original[0]!,
                providerSessionId: scenario === "legacy" ? "" : "session-a",
              },
            ];
      storedShowings = storedShowings.map((row, index) => ({
        ...row,
        id: index + 1,
      }));
      const before = structuredClone(storedShowings);
      const incoming =
        scenario === "lost sessions"
          ? original.map((s) => ({ ...s, providerSessionId: "" }))
          : [
              {
                ...original[0]!,
                movieId: 5,
                providerSessionId:
                  scenario === "changed session" ? "replacement" : "session-a",
                providerFilmId:
                  scenario === "changed film ID" ? "film-b" : "film-a",
              },
            ];
      const later = {
        ...original[0]!,
        dateTime: new Date("2099-12-01T20:00:00Z"),
        providerSessionId: "later",
      };
      const result = await persistProviderShowings(
        [catalog],
        [...incoming, later],
      );
      expect(result).toMatchObject({
        heldShowings: incoming.length,
        createdCount: 1,
      });
      expect(result.identityHolds).toHaveLength(incoming.length);
      expect(storedShowings.slice(0, before.length)).toEqual(before);
      expect(storedShowings.at(-1)).toMatchObject({
        providerSessionId: "later",
        isListed: true,
      });
    },
  );

  const legacySlot = (dateTime: Date) => {
    const catalog = standardCatalog();
    catalog.completeCinemaPrograms = [
      { cinemaId: 10, from: new Date(Date.now() - 60_000) },
    ];
    const row = {
      cinemaId: 10,
      movieId: 4,
      rawMovieName: "Film",
      sourceProvider: "CineStar",
      providerFilmId: "film-a",
      dateTime,
      bookingUrl: "https://example.test/new",
      showingAdditionalData: [],
    };
    const parallel = {
      ...row,
      movieId: 6,
      rawMovieName: "Other film",
      providerFilmId: "film-b",
      providerSessionId: "session-c",
    };
    storedShowings = [
      {
        ...row,
        id: 1,
        providerSessionId: "",
        bookingUrl: "old",
        isListed: true,
      },
      { ...parallel, id: 2, bookingUrl: "old", isListed: true },
    ];
    return {
      catalog,
      row,
      incoming: [
        { ...row, providerSessionId: "session-a" },
        { ...row, providerSessionId: "session-b" },
        parallel,
      ],
    };
  };
  const freshnessWrites = () =>
    replacementTransaction.cinema.updateMany.mock.calls.length;

  test.each(["same movie", "changed movie"])(
    "an elapsed legacy conflict (%s) keeps history without blocking a complete future programme",
    async (scenario) => {
      const { persistProviderShowings } =
        await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
      const { catalog, row, incoming } = legacySlot(
        new Date(Date.now() - 60 * 60 * 1000),
      );
      if (scenario === "changed movie")
        for (const session of incoming.slice(0, 2)) session.movieId = 5;
      const history = structuredClone(storedShowings);
      const withdrawn = {
        ...row,
        id: 3,
        providerSessionId: "gone",
        dateTime: new Date("2099-12-01T18:00:00Z"),
        isListed: true,
      };
      storedShowings.push(withdrawn);
      const later = {
        ...row,
        providerSessionId: "later",
        dateTime: new Date("2099-12-01T20:00:00Z"),
      };
      const writes = freshnessWrites();
      for (const createdCount of [1, 0]) {
        expect(
          await persistProviderShowings([catalog], [...incoming, later]),
        ).toEqual({ heldShowings: 0, createdCount, identityHolds: [] });
        expect(storedShowings).toHaveLength(4);
        expect(storedShowings.slice(0, 2)).toEqual(history);
        expect(storedShowings[2]!.isListed).toBe(false);
        expect(storedShowings[3]).toMatchObject({
          providerSessionId: "later",
          isListed: true,
        });
      }
      expect(freshnessWrites()).toBe(writes + 2);
    },
  );

  test.each(["no", "only later", "another provider's"])(
    "an elapsed legacy conflict stays held with %s complete coverage",
    async (coverage) => {
      const { persistProviderShowings } =
        await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
      const { catalog, incoming } = legacySlot(
        new Date(Date.now() - 60 * 60 * 1000),
      );
      if (coverage === "no") catalog.completeCinemaPrograms = [];
      else if (coverage === "only later")
        catalog.completeCinemaPrograms![0]!.from = new Date("2099-12-01");
      else for (const row of incoming) row.sourceProvider = "KinoHeld";
      const history = structuredClone(storedShowings);
      const writes = freshnessWrites();
      expect(await persistProviderShowings([catalog], incoming)).toMatchObject({
        heldShowings: 3,
        createdCount: 0,
      });
      expect(storedShowings).toEqual(history);
      expect(freshnessWrites()).toBe(writes);
    },
  );

  // Movies 1 and 2 are confirmed films, 3 and 4 are unmatched titles.
  test.each([
    ["an unmatched title stays unmatched", "", 3, 4, null, 4],
    ["an unmatched title is recognized", "", 3, 1, 0.95, 1],
    ["an uncertain match waits for review", "", 3, 1, 0.89, "held"],
    ["a title-only match is corrected", "", 1, 2, 0.95, 2],
    ["a confirmed film survives a failed match", "", 1, 4, null, 1],
    ["a contradicted film waits for review", "", 1, 4, "conflict", "held"],
    ["the same session keeps its confirmed film", "s", 1, 4, null, 1],
    ["the same session never swaps confirmed films", "s", 1, 2, 0.95, "held"],
  ] as const)(
    "Kinoheld replaces old listings without losing films: %s",
    async (_, session, before, after, match, expected) => {
      const { persistProviderShowings } =
        await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
      const { catalog, row } = legacySlot(new Date("2099-12-01T18:00:00Z"));
      existingMovies = [101, 102, null, null].map((tmdbMovieId, index) => ({
        id: index + 1,
        canonicalKey: `movie-${index + 1}`,
        name: "Film",
        normalizedTitle: "Film",
        tmdbMovieId,
        coverUrl: null,
        coverStorageKey: null,
        coverConfidence: null,
        tmdbSearchFailedOn: null,
      }));
      const listing = { ...row, sourceProvider: "KinoHeld" };
      storedShowings = [
        {
          ...listing,
          id: 1,
          movieId: before,
          // Random film IDs were stored before; the title still matches.
          providerFilmId: "6b342e2d7c2e6",
          providerSessionId: session,
          matcherVersion: 11,
          isListed: true,
        },
      ];
      catalog.provider = "KinoHeld";
      catalog.cinemaSourceKeys = {
        10: providerSourceKey("KinoHeld", providerCinemas[0]!),
      };
      const matched = typeof match === "number";
      const result = await persistProviderShowings(
        [catalog],
        [
          {
            ...listing,
            movieId: after,
            providerFilmId: null,
            providerSessionId: "s",
            bookingUrl: "https://example.test/current",
            matcherVersion: 31,
            matchEvaluation: {
              requestedTitle: "Film",
              normalizedTitle: "Film",
              threshold: 0.68,
              bestCandidate: null,
              acceptedCandidate: matched
                ? {
                    tmdbMovieId: 100 + after,
                    title: "Film",
                    originalTitle: "Film",
                    posterPath: null,
                    releaseDate: null,
                    popularity: 0,
                    confidence: match,
                    sourceQuery: "Film",
                  }
                : null,
              decisionReason: matched ? "matched" : "insufficient-evidence",
              rejectedCandidates:
                match === "conflict"
                  ? [
                      {
                        tmdbMovieId: 101,
                        directorConflict: true,
                        runtimeConflict: false,
                        observedDirectors: [],
                        observedRuntime: null,
                      },
                    ]
                  : [],
            },
          },
        ],
      );
      expect(result.heldShowings).toBe(expected === "held" ? 1 : 0);
      const listed = storedShowings.filter((stored) => stored.isListed);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject(
        expected === "held"
          ? { movieId: before, bookingUrl: "https://example.test/new" }
          : {
              movieId: expected,
              providerSessionId: "s",
              bookingUrl: "https://example.test/current",
              matcherVersion: expected === before ? 11 : 31,
            },
      );
    },
  );

  test("activation still rejects an elapsed legacy conflict", async () => {
    const { reconcileProgramme } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
    const { catalog, incoming } = legacySlot(
      new Date(Date.now() - 60 * 60 * 1000),
    );
    const history = structuredClone(storedShowings);
    await expect(
      reconcileProgramme(
        replacementTransaction as unknown as Prisma.TransactionClient,
        [catalog],
        incoming,
        undefined,
        "activation",
      ),
    ).rejects.toThrow("Ambiguous programme during provider activation");
    expect(storedShowings).toEqual(history);
  });

  test.each(["complete", "partial"])(
    "future same-movie legacy rows migrate to parallel sessions only with complete coverage: %s feed",
    async (feed) => {
      const complete = feed === "complete";
      const { persistProviderShowings } =
        await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
      const { catalog, incoming } = legacySlot(
        new Date("2099-12-01T18:00:00Z"),
      );
      if (!complete) catalog.completeCinemaPrograms = [];
      const before = structuredClone(storedShowings);
      const writes = freshnessWrites();
      for (const createdCount of complete ? [2, 0] : [0, 0])
        expect(
          await persistProviderShowings([catalog], incoming),
        ).toMatchObject({
          heldShowings: complete ? 0 : 3,
          createdCount,
        });
      expect(freshnessWrites()).toBe(writes + (complete ? 2 : 0));
      if (!complete) {
        expect(storedShowings).toEqual(before);
        return;
      }
      expect(storedShowings).toHaveLength(4);
      expect(storedShowings[0]).toEqual({ ...before[0]!, isListed: false });
      expect(
        storedShowings
          .filter((row) => row.isListed)
          .map((row) => [row.movieId, row.providerSessionId]),
      ).toEqual([
        [6, "session-c"],
        [4, "session-a"],
        [4, "session-b"],
      ]);
    },
  );

  test("a confirmed session survives an abstention, while a conflicting film only blocks its own room", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const catalog = standardCatalog();
    acceptedCandidate = {
      tmdbMovieId: 670,
      title: "Film",
      posterPath: null,
      confidence: 0.99,
    };
    storedTmdbMetadataIds.add(670);
    await resolveAndPersistCatalog([catalog]);
    const original = structuredClone(storedShowings);
    acceptedCandidate = null;
    catalog.showings[0]!.providerFilmId = "different-film";
    catalog.showings[1]!.evidence = { runtimeMinutes: 103 };
    catalog.showings[1]!.bookingUrl = "https://example.test/updated";
    const result = await resolveAndPersistCatalog([catalog]);
    expect(result.identityHolds).toMatchObject([
      {
        cinemaId: 10,
        previousMovieId: original[0]!.movieId,
        reason: "Provider film ID changed for the same session",
      },
    ]);
    expect(storedShowings).toEqual([
      original[0]!,
      { ...original[1]!, bookingUrl: "https://example.test/updated" },
    ]);
  });

  test.each([0.89, 0.9])(
    "regular imports promote verified fallback sessions at high confidence: %s",
    async (confidence) => {
      const { resolveAndPersistCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
      const catalog = standardCatalog();
      catalog.showings[1]!.dateTime = new Date("2099-12-02T18:00:00Z");
      await resolveAndPersistCatalog([
        { ...catalog, showings: catalog.showings.slice(0, 1) },
      ]);
      storedShowings[0]!.matchEvaluatedAt = new Date(
        Date.now() - 25 * 60 * 60 * 1000,
      );
      const fallback = storedShowings[0]!.movieId;
      acceptedCandidate = {
        tmdbMovieId: 670,
        title: "Film",
        posterPath: null,
        confidence,
      };
      storedTmdbMetadataIds.add(670);
      for (let i = 0; i < 2; i++) {
        const result = await resolveAndPersistCatalog([catalog]);
        expect(result.heldShowings).toBe(confidence === 0.9 ? 0 : 1);
        expect(storedShowings[0]).toMatchObject({
          movieId: fallback,
          isListed: confidence < 0.9,
        });
        expect(storedShowings.filter((row) => row.isListed)).toHaveLength(2);
        expect(storedShowings[1]!.movieId).not.toBe(fallback);
      }
    },
  );

  test.each([670, 671])(
    "a corrected runtime can only promote the previously rejected film: %s",
    async (tmdbMovieId) => {
      const { resolveAndPersistCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
      const catalog = standardCatalog();
      const showing = catalog.showings[0]!;
      catalog.showings = [showing];
      showing.evidence = { director: "Ada", runtimeMinutes: 165 };
      await resolveAndPersistCatalog([catalog]);
      Object.assign(storedShowings[0]!.matchEvaluation!, {
        decisionReason: "identity-evidence-conflict",
        rejectedCandidates: [
          {
            tmdbMovieId: 670,
            runtimeConflict: true,
            directorConflict: false,
            observedRuntime: 152,
            observedDirectors: ["Ada"],
          },
        ],
      });
      showing.evidence = { director: "Ada", runtimeMinutes: 150 };
      acceptedCandidate = {
        tmdbMovieId,
        title: "Film",
        confidence: 0.98,
        posterPath: null,
      };
      storedTmdbMetadataIds.add(tmdbMovieId);
      const result = await resolveAndPersistCatalog([catalog]);
      expect(result.heldShowings).toBe(tmdbMovieId === 670 ? 0 : 1);
      expect(storedShowings[0]!.isListed).toBe(tmdbMovieId !== 670);
    },
  );

  test.each(["Cinfinity", "KinoTicketsExpress"])(
    "%s can identify a legacy fallback only by a unique unchanged ticket link",
    async (provider) => {
      const { resolveAndPersistCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
      const catalog = standardCatalog();
      catalog.provider = provider;
      catalog.cinemaSourceKeys = {
        10: providerSourceKey(provider, providerCinemas[0]!),
      };
      const showing = catalog.showings[0]!;
      catalog.showings = [showing];
      showing.provider = provider;
      const ticket = "https://example.test/booking/123";
      showing.bookingUrl = ticket;
      showing.providerSessionId = "";
      await resolveAndPersistCatalog([catalog]);
      const legacy = storedShowings[0]!;
      legacy.matchEvaluatedAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
      acceptedCandidate = {
        tmdbMovieId: 670,
        title: "Film",
        posterPath: null,
        confidence: 0.99,
      };
      storedTmdbMetadataIds.add(670);
      const retry = {
        retryUnmatched: true,
        onPhase: () => {},
        onProgress: () => {},
      };
      showing.providerSessionId = provider === "Cinfinity" ? "123" : ticket;
      legacy.bookingUrl = "https://example.test/booking/other";
      expect(
        (await resolveAndPersistCatalog([catalog], retry)).heldShowings,
      ).toBe(1);
      legacy.bookingUrl = ticket;
      const parallel = {
        ...legacy,
        id: 999,
        movieId: 999,
        providerFilmId: "other-film",
        rawMovieName: "Other film",
        providerSessionId: "parallel",
      };
      storedShowings.push(parallel);
      expect(
        (await resolveAndPersistCatalog([catalog], retry)).heldShowings,
      ).toBe(1);
      expect(storedShowings.pop()).toBe(parallel);
      expect(
        (
          await resolveAndPersistCatalog(
            [{ ...catalog, completeCinemaPrograms: [] }],
            retry,
          )
        ).heldShowings,
      ).toBe(1);
      expect(legacy.isListed).toBe(true);
      expect((await resolveAndPersistCatalog([catalog])).heldShowings).toBe(0);
      expect(legacy.isListed).toBe(false);
      const listed = storedShowings.filter((row) => row.isListed);
      expect(listed).toHaveLength(1);
      expect(
        existingMovies.find((movie) => movie.id === listed[0]!.movieId)
          ?.tmdbMovieId,
      ).toBe(670);
    },
  );

  test("new credits preserve an unmatched film and refresh its booking snapshot", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const catalog = standardCatalog();
    await resolveAndPersistCatalog([catalog]);
    const id = storedShowings[0]!.movieId;
    const film = {
      cinemaId: 10,
      name: "Film",
      providerFilmId: "film-a",
      evidence: { cast: ["Anna Beispiel"] },
      sourceMetadata: { fallback: { overview: "Test" } },
    };
    catalog.movies = [film, film];
    catalog.showings[0]!.sourceMetadata = {
      booking: {
        endsAt: "2099-12-01T20:30:00Z",
        soldOut: true,
        bookable: true,
      },
    };
    expect((await resolveAndPersistCatalog([catalog])).heldShowings).toBe(0);
    expect(storedShowings[0]).toMatchObject({
      movieId: id,
      sourceEvidence: film.evidence,
      sourceMetadata: { movie: film.sourceMetadata },
    });
    expect(storedShowings[0]!.showingAdditionalData).toEqual([
      "Ende: 21:30 Uhr",
      expect.stringMatching(/^Ausverkauft \(Stand: /),
    ]);
  });

  const cineStarDetail = (casts: string[], duration = 100) => ({
    id: 915,
    duration,
    productionYear: "2020",
    unmappedStars: { directors: ["D"], casts },
  });
  const cineStarLink =
    "https://webticketing3.cinestar.de/?cinemaId=37094&movieSessionId=";
  // `null` stands for a failed request.
  const refreshCineStar = async (
    detail: object | null,
    { directory = true, systemId = "131947" } = {},
  ) => {
    const { createCineStarClient } =
      await import("@waslaeuftin/cinema-providers/internal/providers/cinestar/getCineStarMovies");
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const catalog = standardCatalog();
    const programme = await createCineStarClient((url) => {
      if (url.includes("/movie/"))
        return detail
          ? Promise.resolve(detail)
          : Promise.reject(new Error("HTTP 503"));
      if (url.endsWith("/cinema/"))
        return directory
          ? Promise.resolve([
              {
                id: 101,
                cinemaNumber: 37094,
                ticketingLink: `${cineStarLink}%SYSTEM_SESSION_ID%`,
              },
            ])
          : Promise.reject(new Error("HTTP 503"));
      return Promise.resolve(
        url.endsWith("/show/")
          ? [
              {
                _type: "movie",
                movie: 915,
                title: "Film",
                poster: "",
                showtimes: [
                  {
                    id: 42,
                    cinema: 101,
                    system: "vista",
                    systemId,
                    datetime: "2099-12-01 19:00 CET",
                    attributes: [],
                  },
                ],
              },
            ]
          : [],
      );
    })(10, 101);
    const update: ProviderCatalog = {
      ...catalog,
      ...programme,
      showings: programme.showings.flat(),
    };
    const writes = freshnessWrites();
    const { heldShowings } = await resolveAndPersistCatalog([update]);
    return {
      held: heldShowings,
      fresh: freshnessWrites() - writes === 1,
      failed: update.failedCinemaIds ?? [],
    };
  };
  const refreshed = { held: 0, fresh: true, failed: [] };
  const matchOnly2020 = () => {
    storedTmdbMetadataIds.add(670);
    acceptedCandidatesByYear.set(2020, {
      tmdbMovieId: 670,
      title: "Film",
      posterPath: null,
      confidence: 0.99,
    });
  };

  test.each(["unmatched", "matched"])(
    "failed CineStar details keep the stored %s film and its evidence",
    async (state) => {
      if (state === "matched") matchOnly2020();
      await refreshCineStar(cineStarDetail(["A"]));
      const { movieId, sourceEvidence } = storedShowings[0]!;
      // Also when the stored decision has expired and is evaluated again.
      for (const ageDays of [0, 8]) {
        storedShowings[0]!.matchEvaluatedAt = new Date(
          Date.now() - ageDays * 24 * 60 * 60 * 1000,
        );
        expect(await refreshCineStar(null)).toEqual(refreshed);
        expect(storedShowings).toHaveLength(1);
        expect(storedShowings[0]).toMatchObject({ movieId, sourceEvidence });
        expect(existingMovies).toHaveLength(1);
      }
      expect(await refreshCineStar(cineStarDetail(["A"]))).toEqual(refreshed);
      expect(existingMovies).toHaveLength(1);
    },
  );

  test("a film first seen without CineStar details keeps its identity once they load", async () => {
    expect(await refreshCineStar(null)).toEqual(refreshed);
    const { canonicalKey } = existingMovies[0]!;
    expect(await refreshCineStar(cineStarDetail(["A"]))).toEqual(refreshed);
    expect(existingMovies.map((movie) => movie.canonicalKey)).toEqual([
      canonicalKey,
    ]);
  });

  test("a growing or shrinking cast keeps an unmatched film across repeated refreshes", async () => {
    await refreshCineStar(cineStarDetail(["A"]));
    const { canonicalKey } = existingMovies[0]!;
    for (const cast of [["A", "B"], ["A", "B"], ["C", "B", "A"], ["B"], []]) {
      expect(await refreshCineStar(cineStarDetail(cast))).toEqual(refreshed);
      expect(storedShowings).toHaveLength(1);
      expect(existingMovies.map((movie) => movie.canonicalKey)).toEqual([
        canonicalKey,
      ]);
    }
  });

  test.each(["abstention", "outage"])(
    "a longer cast keeps a confirmed film despite a TMDB %s",
    async (scenario) => {
      matchOnly2020();
      await refreshCineStar(cineStarDetail(["A"]));
      const { movieId, matchEvaluatedAt } = storedShowings[0]!;
      acceptedCandidatesByYear.clear();
      if (scenario === "outage") evaluationError = new Error("TMDB HTTP 503");
      expect(await refreshCineStar(cineStarDetail(["A", "B"]))).toEqual(
        refreshed,
      );
      expect(storedShowings).toHaveLength(1);
      expect(storedShowings[0]).toMatchObject({
        movieId,
        matchEvaluatedAt,
        sourceEvidence: { cast: ["A", "B"] },
      });
    },
  );

  test("a newer abstention for another cast vetoes an older match", async () => {
    matchOnly2020();
    await refreshCineStar(cineStarDetail(["A"]));
    const positive = storedShowings[0]!;
    positive.matchEvaluatedAt = new Date(Date.now() - 2000);
    cachedShowings = [
      {
        ...positive,
        sourceEvidence: { ...(positive.sourceEvidence as object), cast: ["B"] },
        matchEvaluatedAt: new Date(Date.now() - 1000),
        matchEvaluation: {
          ...(positive.matchEvaluation as object),
          acceptedCandidate: null,
        },
      },
    ];
    evaluationError = new Error("TMDB HTTP 503");
    const before = structuredClone(storedShowings);
    expect(await refreshCineStar(cineStarDetail(["A", "B"]))).toEqual({
      held: 0,
      fresh: false,
      failed: [10],
    });
    expect(storedShowings).toEqual(before);
  });

  test.each([
    ["different cast", cineStarDetail(["B", "C"])],
    ["different runtime with a longer cast", cineStarDetail(["A", "B"], 140)],
  ])("still holds a real identity conflict: %s", async (_name, detail) => {
    await refreshCineStar(cineStarDetail(["A"]));
    const before = structuredClone(storedShowings);
    for (let i = 0; i < 2; i++) {
      expect(await refreshCineStar(detail)).toEqual({
        held: 1,
        fresh: false,
        failed: [],
      });
      expect(storedShowings).toEqual(before);
    }
  });

  test("a failed CineStar directory keeps only the ticket link of the same session", async () => {
    const detail = cineStarDetail(["A"]);
    await refreshCineStar(detail);
    const url = `${cineStarLink}131947`;
    expect(storedShowings[0]!.bookingUrl).toBe(url);
    expect(await refreshCineStar(detail, { directory: false })).toEqual(
      refreshed,
    );
    expect(storedShowings[0]!.bookingUrl).toBe(url);
    // A withdrawn session can reappear while the directory is offline.
    storedShowings[0]!.isListed = false;
    await refreshCineStar(detail, { directory: false });
    expect(storedShowings[0]).toMatchObject({
      isListed: true,
      bookingUrl: url,
    });
    // The old link would sell tickets for another performance.
    await refreshCineStar(detail, { directory: false, systemId: "31947" });
    expect(storedShowings[0]!.bookingUrl).toBeNull();
    await refreshCineStar(detail, { systemId: "31947" });
    expect(storedShowings[0]!.bookingUrl).toBe(`${cineStarLink}31947`);
  });

  test("explicit retry promotes only a verified source fallback inside complete coverage", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const catalog = standardCatalog();
    const tomorrow = new Date("2099-12-02T18:00:00Z");
    catalog.showings[1]!.dateTime = tomorrow;
    await resolveAndPersistCatalog([catalog]);
    const fallback = storedShowings[0]!.movieId;
    for (const showing of catalog.showings)
      showing.evidence = { cast: ["Anna Beispiel"] };
    for (const row of storedShowings)
      row.matchEvaluatedAt = new Date(Date.now() - 1000);
    acceptedCandidate = {
      tmdbMovieId: 670,
      title: "Film",
      posterPath: null,
      confidence: 0.99,
    };
    storedTmdbMetadataIds.add(670);
    const retry = {
      retryUnmatched: true,
      onPhase: () => {},
      onProgress: () => {},
    };
    const partial = await resolveAndPersistCatalog(
      [{ ...catalog, completeCinemaPrograms: [] }],
      retry,
    );
    expect(partial.heldShowings).toBe(2);
    const firstDay = await resolveAndPersistCatalog(
      [
        {
          ...catalog,
          showings: catalog.showings.slice(0, 1),
          completeCinemaPrograms: [
            { cinemaId: 10, from: new Date(), to: tomorrow },
          ],
        },
      ],
      retry,
    );
    expect(firstDay.heldShowings).toBe(0);
    expect(
      storedShowings.filter((row) => row.isListed && row.movieId === fallback),
    ).toHaveLength(1);
    const result = await resolveAndPersistCatalog([catalog]);
    expect(result.heldShowings).toBe(0);
    const listed = storedShowings.filter((row) => row.isListed);
    expect(listed).toHaveLength(2);
    expect(listed.every((row) => row.movieId !== fallback)).toBe(true);
    expect(
      existingMovies.find((movie) => movie.id === listed[0]!.movieId)
        ?.tmdbMovieId,
    ).toBe(670);
  });

  test("complete standard refresh updates URLs and withdraws only the missing session within coverage", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const catalog = standardCatalog();
    await resolveAndPersistCatalog([catalog]);
    const ids = storedShowings.map((row) => row.id);
    storedShowings.push({
      ...storedShowings[0]!,
      dateTime: new Date("2100-01-01T18:00:00Z"),
      id: 99,
    });
    await resolveAndPersistCatalog([
      {
        ...catalog,
        showings: [
          { ...catalog.showings[0]!, bookingUrl: "https://example.test/new" },
        ],
      },
    ]);
    expect(storedShowings.map((row) => row.id)).toEqual([...ids, 99]);
    expect(storedShowings[0]).toMatchObject({
      isListed: true,
      bookingUrl: "https://example.test/new",
    });
    expect(storedShowings[1]).toMatchObject({
      isListed: false,
      providerSessionId: "session-b",
    });
    expect(storedShowings[2]).toMatchObject({ isListed: true });
    // A confirmed empty window is a successful refresh, not a broken response.
    await resolveAndPersistCatalog([{ ...catalog, movies: [], showings: [] }]);
    expect(storedShowings[0]!.isListed).toBe(false);
    expect(storedShowings[2]!.isListed).toBe(true);
  });

  test("partial standard feeds update admitted URLs without withdrawing or losing successful freshness", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const catalog = standardCatalog();
    await resolveAndPersistCatalog([catalog]);
    const calls = replacementTransaction.cinema.updateMany.mock.calls.length;
    await resolveAndPersistCatalog([
      {
        ...catalog,
        completeCinemaPrograms: [],
        showings: [{ ...catalog.showings[0]!, bookingUrl: null }],
        failedCinemaIds: [11],
      },
    ]);
    expect(storedShowings.every((row) => row.isListed)).toBe(true);
    expect(storedShowings[0]!.bookingUrl).toBeNull();
    expect(replacementTransaction.cinema.updateMany.mock.calls.length).toBe(
      calls + 1,
    );
    expect(
      replacementTransaction.cinema.updateMany.mock.calls.at(-1)?.[0],
    ).toMatchObject({ where: { id: { in: [10] } } });
    const changed = await resolveAndPersistCatalog([
      {
        ...catalog,
        completeCinemaPrograms: [],
        showings: [{ ...catalog.showings[0]!, providerSessionId: "renamed" }],
      },
    ]);
    expect(changed.heldShowings).toBe(1);
    expect(storedShowings).toHaveLength(2);
    expect(replacementTransaction.cinema.updateMany.mock.calls.length).toBe(
      calls + 1,
    );
  });

  test("standard refresh rolls back withdrawals on write failure and refuses changed mappings", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const catalog = standardCatalog();
    await resolveAndPersistCatalog([catalog]);
    const previous = structuredClone(storedShowings);
    replacementTransaction.showing.createMany.mockImplementationOnce(() =>
      Promise.reject(new Error("write failure")),
    );
    await expect(
      resolveAndPersistCatalog([
        { ...catalog, showings: [catalog.showings[0]!] },
      ]),
    ).rejects.toThrow("write failure");
    expect(storedShowings).toEqual(previous);
    providerCinemas[0]!.cineStarCinemaId = 999;
    await expect(resolveAndPersistCatalog([catalog])).rejects.toThrow(
      "mapping changed",
    );
    expect(storedShowings).toEqual(previous);
  });

  test("expired confirmed source survives a TMDB outage; changed evidence is deferred without withdrawals", async () => {
    const { resolveAndPersistCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
    const catalog = standardCatalog();
    acceptedCandidate = {
      tmdbMovieId: 670,
      title: "Film",
      posterPath: null,
      confidence: 0.99,
    };
    storedTmdbMetadataIds.add(670);
    await resolveAndPersistCatalog([catalog]);
    const originalId = storedShowings[0]!.movieId;
    for (const row of storedShowings)
      row.matchEvaluatedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const evaluatedAt = storedShowings[0]!.matchEvaluatedAt;
    evaluationError = new Error("TMDB HTTP 503");
    await resolveAndPersistCatalog([
      { ...catalog, showings: [catalog.showings[0]!] },
    ]);
    expect(storedShowings[0]).toMatchObject({
      movieId: originalId,
      isListed: true,
      matchEvaluatedAt: evaluatedAt,
    });
    const previous = structuredClone(storedShowings);
    const changed = {
      ...catalog,
      showings: [
        { ...catalog.showings[0]!, evidence: { productionYear: 2020 } },
      ],
    };
    const writes = replacementTransaction.cinema.updateMany.mock.calls.length;
    await resolveAndPersistCatalog([changed]);
    expect(changed.failedCinemaIds).toEqual([10]);
    expect(changed.fetchedCinemaIds).toEqual([]);
    expect(changed.completeCinemaPrograms).toEqual([]);
    expect(replacementTransaction.cinema.updateMany.mock.calls.length).toBe(
      writes,
    );
    expect(storedShowings).toEqual(previous);
  });

  test.each([
    { reverse: false, inconsistentMovie: false },
    { reverse: true, inconsistentMovie: false },
    { reverse: false, inconsistentMovie: true },
    { reverse: true, inconsistentMovie: true },
  ])(
    "a newer negative vetoes older positive outage fallback (reverse=$reverse, inconsistentMovie=$inconsistentMovie)",
    async ({ reverse, inconsistentMovie }) => {
      const { MOVIE_MATCHER_VERSION } =
        await import("@waslaeuftin/helpers/tmdb/TmdbMovieMatcher");
      const { resolveAndPersistCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
      const catalog = standardCatalog();
      acceptedCandidate = {
        tmdbMovieId: 670,
        title: "Film",
        posterPath: null,
        confidence: 0.99,
      };
      storedTmdbMetadataIds.add(670);
      await resolveAndPersistCatalog([catalog]);
      const positive = storedShowings[0]!;
      for (const row of storedShowings)
        row.matchEvaluatedAt = new Date(Date.now() - 26 * 60 * 60 * 1000);
      const negativeMovie = {
        ...existingMovies[0]!,
        id: 99,
        canonicalKey: "source:negative",
        tmdbMovieId: null,
        coverUrl: null,
      };
      existingMovies.push(negativeMovie);
      const negative = {
        ...positive,
        movieId: inconsistentMovie ? positive.movieId : negativeMovie.id,
        sourceEvidence: {},
        matcherVersion: MOVIE_MATCHER_VERSION,
        matchEvaluatedAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
        matchEvaluation: {
          requestedTitle: "Film",
          normalizedTitle: "Film",
          threshold: 0.68,
          bestCandidate: null,
          acceptedCandidate: null,
        },
      };
      cachedShowings = reverse ? [negative, positive] : [positive, negative];
      const previous = structuredClone(storedShowings);
      const writes = replacementTransaction.cinema.updateMany.mock.calls.length;
      evaluationError = new Error("TMDB HTTP 503");
      const result = await resolveAndPersistCatalog([catalog]);
      expect(result.totalShowings).toBe(0);
      expect(result.tmdbMatched).toBe(0);
      expect(catalog.failedCinemaIds).toEqual([10]);
      expect(storedShowings).toEqual(previous);
      expect(replacementTransaction.cinema.updateMany.mock.calls.length).toBe(
        writes,
      );
    },
  );

  test.each(["CineStar", "Yorck", "CinemaxxVue"])(
    "TMDB failure defers only its cinema, including replacement and freshness (%s)",
    async (provider) => {
      const { nativeCinemaSourceKey } =
        await import("@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders");
      const { persistNativeCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/persistNativeCatalog");
      const { persistCinemaxxVueCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/persistCinemaxxVueCatalog");
      const { resolveAndPersistCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog");
      const ids =
        provider === "Yorck"
          ? [42, 43]
          : provider === "CinemaxxVue"
            ? [1490, 1491]
            : [10, 11];
      const [firstId, secondId] = ids as [number, number];
      const mappings = ids.map((id, index) => ({
        id,
        providerCinemaId: 1931 + index,
      }));
      const nativeCinema = (id: number, index: number) =>
        ({
          id,
          yorckCinemaId: String(1001 + index),
          yorckCinemaSlug: index ? "other" : "delphi-lux",
          cinetixxCinemaId: null,
          cineprogBaseUrl: null,
          dolphinHost: null,
          uciCinemaId: null,
          uciCinemaSlug: null,
          dieselKinoSlug: null,
          starMovieSlug: null,
          megaplexSlug: null,
        }) as Cinema;
      providerCinemas =
        provider === "Yorck"
          ? [nativeCinema(secondId, 1)]
          : provider === "CineStar"
            ? ids.map(
                (id, index) =>
                  ({ id, cineStarCinemaId: 101 + index }) as Cinema,
              )
            : [];
      for (const mapping of provider === "CinemaxxVue" ? mappings : [])
        storedMappings.set(mapping.id, mapping.providerCinemaId);
      const catalog: ProviderCatalog = {
        provider,
        fetchedCinemaIds: [...ids],
        cinemaSourceKeys: Object.fromEntries(
          ids.map((id, index) => [
            id,
            provider === "Yorck"
              ? nativeCinemaSourceKey(nativeCinema(id, index))
              : provider === "CinemaxxVue"
                ? String(1931 + index)
                : providerSourceKey(provider, providerCinemas[index]!),
          ]),
        ),
        completeCinemaPrograms: ids.map((cinemaId) => ({
          cinemaId,
          from: new Date(),
        })),
        movies: [],
        showings: ids.flatMap((cinemaId, index) =>
          [0, 1].map((session) => ({
            cinemaId,
            provider,
            providerFilmId: `film-${index}`,
            providerSessionId: `${cinemaId}-${session}`,
            movieName: index ? "Other Film" : "Film",
            dateTime: new Date("2099-12-01T18:00:00Z"),
            bookingUrl: "https://example.test/old",
          })),
        ),
      };
      const persist = (catalog: ProviderCatalog) =>
        provider === "Yorck"
          ? persistNativeCatalog([catalog])
          : provider === "CinemaxxVue"
            ? persistCinemaxxVueCatalog([catalog], mappings)
            : resolveAndPersistCatalog([catalog]);
      await persist(catalog);
      const previousFirst = structuredClone(
        storedShowings.filter((row) => row.cinemaId === firstId),
      );
      const update: ProviderCatalog = {
        ...catalog,
        showings: catalog.showings
          .filter((row) => row.providerSessionId?.endsWith("-0"))
          .map((row) => ({
            ...row,
            bookingUrl: "https://example.test/new",
            evidence: row.cinemaId === firstId ? { productionYear: 2020 } : {},
          })),
      };
      evaluationErrorsByTitle.set("Film", new Error("TMDB HTTP 503"));
      await persist(update);
      expect(update.failedCinemaIds).toEqual([firstId]);
      expect(update.fetchedCinemaIds).toEqual([secondId]);
      expect(
        update.completeCinemaPrograms?.map((window) => window.cinemaId),
      ).toEqual([secondId]);
      expect(storedShowings.filter((row) => row.cinemaId === firstId)).toEqual(
        previousFirst,
      );
      expect(
        storedShowings.find((row) => row.providerSessionId === `${secondId}-0`),
      ).toMatchObject({
        isListed: true,
        bookingUrl: "https://example.test/new",
      });
      expect(
        storedShowings.find((row) => row.providerSessionId === `${secondId}-1`),
      ).toMatchObject({ isListed: false });
      expect(
        replacementTransaction.cinema.updateMany.mock.calls.at(-1)?.[0],
      ).toMatchObject({ where: { id: { in: [secondId] } } });
    },
  );

  test("losing ownership between batches preserves completed cinemas and leaves later programmes untouched", async () => {
    const { persistProviderShowings } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
    const catalog = standardCatalog();
    providerCinemas = Array.from(
      { length: 51 },
      (_, index) =>
        ({ id: 1000 + index, cineStarCinemaId: 101 + index }) as Cinema,
    );
    catalog.fetchedCinemaIds = providerCinemas.map((cinema) => cinema.id);
    catalog.cinemaSourceKeys = Object.fromEntries(
      providerCinemas.map((cinema) => [
        cinema.id,
        providerSourceKey("CineStar", cinema),
      ]),
    );
    catalog.completeCinemaPrograms = providerCinemas.map(({ id }) => ({
      cinemaId: id,
      from: new Date("2099-12-01T00:00:00Z"),
    }));
    catalog.showings = [];
    storedShowings = providerCinemas.map(({ id }) => ({
      id,
      cinemaId: id,
      movieId: 4,
      sourceProvider: "CineStar",
      rawMovieName: "Old film",
      dateTime: new Date("2099-12-01T18:00:00Z"),
      isListed: true,
    }));
    let owned = true;
    await expect(
      persistProviderShowings([catalog], [], async () => {
        if (!owned) throw new Error("Lease lost");
        owned = false;
      }),
    ).rejects.toThrow("Lease lost");
    expect(storedShowings[0]!.isListed).toBe(false);
    expect(storedShowings.at(-1)!.isListed).toBe(true);
    await persistProviderShowings([catalog], []);
    expect(storedShowings.some((row) => row.isListed)).toBe(false);
  });

  test("slot checks use a narrow projection in batches of at most 500 timestamps", async () => {
    const { persistProviderShowings } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
    const catalog = standardCatalog();
    const before = replacementTransaction.showing.findMany.mock.calls.length;
    const rows = Array.from({ length: 1201 }, (_, index) => ({
      cinemaId: 10,
      movieId: 1,
      rawMovieName: "Film",
      sourceProvider: "CineStar",
      providerSessionId: String(index),
      dateTime: new Date(Date.UTC(2099, 11, 1, 0, index)),
      showingAdditionalData: [],
    }));
    await persistProviderShowings([catalog], rows);
    const calls =
      replacementTransaction.showing.findMany.mock.calls.slice(before);
    expect(calls).toHaveLength(3);
    for (const [query] of calls) {
      expect(query.where.OR).toBeUndefined();
      expect(query.where.dateTime!.in.length).toBeLessThanOrEqual(500);
      expect(Reflect.get(query, "select")).toMatchObject({
        providerSessionId: true,
        movieId: true,
      });
      expect(
        Reflect.get(Reflect.get(query, "select"), "sourceMetadata"),
      ).toBeUndefined();
    }
  });

  test.each(["CineStar", "native"])(
    "%s keeps successful venues when another venue fails or never answers",
    async (provider) => {
      const providers = await import("@waslaeuftin/cinema-providers/server");
      const natives =
        await import("@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders");
      const { fetchCineStarCatalog, fetchNativeCatalog } =
        await import("@waslaeuftin/helpers/catalogUpdater/fetchProviderCatalogs");
      providerCinemas = [
        { id: 10, lastFetchedAt: null, cineStarCinemaId: 101 },
        { id: 11, lastFetchedAt: null, cineStarCinemaId: 102 },
        { id: 12, lastFetchedAt: null, cineStarCinemaId: 103 },
        { id: 13, lastFetchedAt: null, cineStarCinemaId: 104 },
      ] as Cinema[];
      const fetch = async (cinemaId: number) => {
        if (cinemaId === 11)
          throw new Error(
            "Bun fetch for https://user:secret@proxy.test/shows?key=secret failed: Request failed with status code 503: secret body",
          );
        if (cinemaId === 12) return { movies: [], showings: [] };
        if (cinemaId === 13) return new Promise<never>(() => undefined);
        return {
          movies: [],
          showings: [
            {
              cinemaId: 10,
              movieName: "Film",
              providerSessionId: "a",
              dateTime: new Date("2099-12-01T18:00:00Z"),
            },
          ],
          cinemaSourceKeys: { 10: "native-key" },
        };
      };
      const spy =
        provider === "CineStar"
          ? spyOn(providers, "getCineStarMovies").mockImplementation(
              fetch as never,
            )
          : spyOn(natives, "fetchNativeCinema").mockImplementation(
              (_, cinema) => fetch(cinema.id),
            );
      const warnings = spyOn(console, "warn").mockImplementation(() => {});
      const realSetTimeout = globalThis.setTimeout;
      const timers = spyOn(globalThis, "setTimeout").mockImplementation(((
        callback: () => void,
        delay: number,
      ) =>
        realSetTimeout(
          callback,
          delay === 10 * 60_000 ? 20 : delay,
        )) as typeof setTimeout);
      const chunks: number[][] = [];
      const progress = {
        onCinemasSelected: () => undefined,
        onChunkProcessed: (processed: number, failed: number) => {
          chunks.push([processed, failed]);
        },
      };
      try {
        const catalog =
          provider === "CineStar"
            ? await fetchCineStarCatalog(progress)
            : await fetchNativeCatalog("Yorck", progress);
        expect(catalog.fetchedCinemaIds).toEqual([10]);
        expect(catalog.failedCinemaIds).toEqual([11, 12, 13]);
        expect(catalog.showings).toHaveLength(1);
        expect(chunks).toEqual([[4, 3]]);
        const logs = JSON.stringify(warnings.mock.calls);
        expect(logs).toContain(
          "cinema 11: Provider request or parsing failed: Bun fetch for https://proxy.test/shows failed: Request failed with status code 503",
        );
        expect(logs).toContain("cinema 12: Unconfirmed empty cinema programme");
        expect(logs).toContain("cinema 13: Cinema time limit exceeded");
        expect(logs).not.toContain("secret");
      } finally {
        timers.mockRestore();
        warnings.mockRestore();
        spy.mockRestore();
      }
    },
  );

  test("rolls back withdrawals and source mappings if refreshing the schedule fails", async () => {
    const { persistCinemaxxVueCatalog } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistCinemaxxVueCatalog");
    storedShowings = [
      {
        id: 42,
        cinemaId: 1490,
        movieId: 99,
        rawMovieName: "Previous source title",
        dateTime: new Date("2099-12-01T18:00:00Z"),
        isListed: true,
      },
    ];
    storedMappings.set(1490, 1931);
    const previous = structuredClone(storedShowings);
    replacementTransaction.showing.createMany.mockImplementationOnce(() =>
      Promise.reject(new Error("insert failed")),
    );
    await expect(
      persistCinemaxxVueCatalog(
        [
          {
            provider: "CinemaxxVue",
            fetchedCinemaIds: [1490],
            cinemaSourceKeys: { 1490: "1931" },
            completeCinemaPrograms: [{ cinemaId: 1490, from: new Date() }],
            movies: [{ cinemaId: 1490, name: "Film" }],
            showings: [
              {
                cinemaId: 1490,
                movieName: "Film",
                provider: "CinemaxxVue",
                providerSessionId: "session-1",
                dateTime: new Date("2026-10-06T18:00:00Z"),
              },
            ],
          },
        ],
        [{ id: 1490, providerCinemaId: 1931 }],
      ),
    ).rejects.toThrow("insert failed");
    expect(storedShowings).toEqual(previous);
    expect(storedMappings.get(1490)).toBe(1931);
  });
});
