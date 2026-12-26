import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import type { Movie, Prisma, Showing, TmdbMetadata } from "@waslaeuftin/db";
import type { TmdbMatchEvaluation } from "@waslaeuftin/types/TmdbMatchEvaluation";
import type { TmdbMovieDetailsResponse } from "@waslaeuftin/types/TmdbMovieDetailsResponse";
import type { TmdbScoredMatch } from "@waslaeuftin/types/TmdbScoredMatch";

mock.module("@waslaeuftin/env", () => ({
  env: {
    TMDB_API_KEY: "test",
    TMDB_MIN_CONFIDENCE_SCORE: 0.68,
  },
}));
// Constructing Prisma is inert; every operation below uses fixture delegates.
// Supply a non-routable fallback solely for the client's import-time validation.
const previousDatabaseUrl = process.env.DATABASE_URL;
process.env.DATABASE_URL ??= "postgresql://fixture:fixture@127.0.0.1:1/fixture";
const { syncTmdbMovieCoversForAllMovies } =
  await import("@waslaeuftin/scripts/update-movies/syncTmdbMovieCovers");
const { runAmbiguousTmdbRepairs } =
  await import("@waslaeuftin/scripts/update-movies/repair-ambiguous-tmdb-matches");
if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;

let restoreFetch: (() => void) | undefined;
beforeEach(() => {
  const spy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async () => {
        throw new Error("Unexpected network access in maintenance fixture");
      },
      { preconnect: globalThis.fetch.preconnect },
    ),
  );
  restoreFetch = () => spy.mockRestore();
});
afterEach(() => restoreFetch?.());

const match: TmdbScoredMatch = {
  tmdbMovieId: 87516,
  title: "Oldboy",
  originalTitle: "Oldboy",
  releaseDate: "2013-01-01",
  posterPath: "/remake.jpg",
  popularity: 150,
  confidence: 0.95,
  sourceQuery: "Oldboy",
};
const evaluation = (accepted = true): TmdbMatchEvaluation => ({
  requestedTitle: "Oldboy",
  normalizedTitle: "oldboy",
  threshold: 0.68,
  bestCandidate: match,
  acceptedCandidate: accepted ? match : null,
  decisionReason: accepted ? "matched" : "ambiguous",
});
const storedMovie = (overrides: Partial<Movie> = {}): Movie => ({
  id: 1,
  name: "Oldboy",
  normalizedTitle: "oldboy",
  canonicalKey: "tmdb:670",
  tmdbMovieId: 670,
  coverUrl: null,
  coverStorageKey: null,
  coverConfidence: null,
  tmdbSearchFailedOn: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...overrides,
});

function coverFixture(movies: Movie[] = [storedMovie()]) {
  const updates: Prisma.MovieUpdateManyArgs[] = [];
  const fetchDetails = mock(
    async (id: number) =>
      ({
        id,
        title: "Oldboy",
        original_title: "올드보이",
        poster_path: "/original.jpg",
        release_date: "2003-01-01",
        popularity: 5,
      }) as TmdbMovieDetailsResponse,
  );
  const evaluate = mock(async () => evaluation());
  const uploadPoster = mock(async () => ({
    publicUrl: "https://fixture.invalid/cover.jpg",
    objectKey: "fixture-cover",
  }));
  let onUpdate = () => {};
  const dependencies = {
    movie: {
      findMany: mock(
        async ({
          where,
          take,
        }: {
          where: { id: { gt?: number } };
          take: number;
        }) =>
          structuredClone(
            movies
              .filter((movie) => movie.id > (where.id.gt ?? 0))
              .slice(0, take),
          ),
      ),
      updateMany: mock(async (args: Prisma.MovieUpdateManyArgs) => {
        onUpdate();
        updates.push(args);
        const movie = movies.find(
          (row) =>
            row.id === args.where?.id &&
            row.tmdbMovieId === args.where.tmdbMovieId &&
            row.canonicalKey === args.where.canonicalKey,
        );
        if (!movie) return { count: 0 };
        Object.assign(movie, args.data);
        return { count: 1 };
      }),
    } as unknown as NonNullable<
      Parameters<typeof syncTmdbMovieCoversForAllMovies>[1]
    >["movie"],
    fetchDetails,
    evaluate,
    uploadPoster,
    createClient: () =>
      ({}) as ReturnType<
        NonNullable<
          Parameters<typeof syncTmdbMovieCoversForAllMovies>[1]
        >["createClient"]
      >,
    assertBucket: async () => {},
    prefix: "fixture",
  };
  return {
    dependencies,
    updates,
    movies,
    beforeUpdate: (fn: () => void) => {
      onUpdate = fn;
    },
  };
}

describe("cover maintenance never repairs identity", () => {
  test("a sparse catalogue continues past a full page of existing covers", async () => {
    const fixture = coverFixture(
      Array.from({ length: 201 }, (_, index) =>
        storedMovie({
          id: index * 3 + 1,
          coverUrl: index < 200 ? "old" : null,
        }),
      ),
    );
    const result = await syncTmdbMovieCoversForAllMovies(
      undefined,
      fixture.dependencies,
    );
    expect(result).toMatchObject({
      consideredMovies: 201,
      skippedExistingCover: 200,
      updatedMovies: 1,
    });
    expect(fixture.updates[0]?.where?.id).toBe(601);
  });
  test.each([false, true])(
    "Oldboy uses ID 670, not the title/remake; force=%s",
    async (forceRefreshExistingCovers) => {
      const fixture = coverFixture([
        storedMovie({
          coverUrl: forceRefreshExistingCovers ? "old-cover" : null,
        }),
        storedMovie({
          id: 2,
          tmdbMovieId: 87516,
          canonicalKey: "tmdb:87516",
          coverUrl: "remake-cover",
        }),
      ]);
      const result = await syncTmdbMovieCoversForAllMovies(
        { forceRefreshExistingCovers },
        fixture.dependencies,
      );
      expect(result.updatedMovies).toBe(forceRefreshExistingCovers ? 2 : 1);
      expect(fixture.dependencies.fetchDetails).toHaveBeenCalledWith(670);
      expect(fixture.dependencies.evaluate).not.toHaveBeenCalled();
      expect(fixture.movies[0]).toMatchObject({
        tmdbMovieId: 670,
        canonicalKey: "tmdb:670",
      });
      for (const update of fixture.updates)
        expect(Object.keys(update.data).sort()).toEqual([
          "coverConfidence",
          "coverStorageKey",
          "coverUrl",
        ]);
    },
  );

  test("canonical-only identity is used without attaching a relation", async () => {
    const fixture = coverFixture([storedMovie({ tmdbMovieId: null })]);
    await syncTmdbMovieCoversForAllMovies(undefined, fixture.dependencies);
    expect(fixture.dependencies.fetchDetails).toHaveBeenCalledWith(670);
    expect(fixture.movies[0]?.tmdbMovieId).toBeNull();
    expect(fixture.dependencies.evaluate).not.toHaveBeenCalled();
  });

  test("conflicting stored key and ID are held read-only", async () => {
    const fixture = coverFixture([storedMovie({ tmdbMovieId: 87516 })]);
    expect(
      (await syncTmdbMovieCoversForAllMovies(undefined, fixture.dependencies))
        .skippedNoTmdbMatch,
    ).toBe(1);
    expect(fixture.dependencies.fetchDetails).not.toHaveBeenCalled();
    expect(fixture.dependencies.evaluate).not.toHaveBeenCalled();
    expect(fixture.updates).toEqual([]);
  });

  test("unknown identity can get a cover, but never a TMDB relation or key", async () => {
    const fixture = coverFixture([
      storedMovie({ tmdbMovieId: null, canonicalKey: "title:oldboy" }),
    ]);
    await syncTmdbMovieCoversForAllMovies(undefined, fixture.dependencies);
    expect(fixture.dependencies.evaluate).toHaveBeenCalledWith("Oldboy");
    expect(fixture.movies[0]).toMatchObject({
      tmdbMovieId: null,
      canonicalKey: "title:oldboy",
      coverUrl: "https://fixture.invalid/cover.jpg",
    });
  });

  test("ambiguous unknown identity uploads and changes nothing", async () => {
    const fixture = coverFixture([
      storedMovie({ tmdbMovieId: null, canonicalKey: "title:oldboy" }),
    ]);
    fixture.dependencies.evaluate.mockImplementation(async () =>
      evaluation(false),
    );
    const result = await syncTmdbMovieCoversForAllMovies(
      undefined,
      fixture.dependencies,
    );
    expect(result.updatedMovies).toBe(0);
    expect(result.skippedNoTmdbMatch).toBe(1);
    expect(fixture.dependencies.uploadPoster).not.toHaveBeenCalled();
    expect(fixture.updates).toEqual([]);
  });

  test("known ID without a poster never falls back to a remake search", async () => {
    const fixture = coverFixture();
    fixture.dependencies.fetchDetails.mockImplementation(
      async (id) => ({ id, poster_path: null }) as TmdbMovieDetailsResponse,
    );
    expect(
      (await syncTmdbMovieCoversForAllMovies(undefined, fixture.dependencies))
        .skippedNoPoster,
    ).toBe(1);
    expect(fixture.dependencies.evaluate).not.toHaveBeenCalled();
    expect(fixture.updates).toEqual([]);
  });

  test("wrong-ID details and lookup outages make no changes", async () => {
    const fixture = coverFixture();
    fixture.dependencies.fetchDetails.mockImplementation(
      async () => ({ id: 87516 }) as TmdbMovieDetailsResponse,
    );
    await expect(
      syncTmdbMovieCoversForAllMovies(undefined, fixture.dependencies),
    ).rejects.toThrow("identity mismatch");
    fixture.dependencies.fetchDetails.mockImplementation(async () => {
      throw new Error("TMDB 503");
    });
    await expect(
      syncTmdbMovieCoversForAllMovies(undefined, fixture.dependencies),
    ).rejects.toThrow("TMDB 503");
    expect(fixture.dependencies.evaluate).not.toHaveBeenCalled();
    expect(fixture.updates).toEqual([]);
  });

  test("compare-and-set prevents attaching an old poster after concurrent remapping", async () => {
    const fixture = coverFixture();
    fixture.beforeUpdate(() => {
      fixture.movies[0]!.tmdbMovieId = 87516;
      fixture.movies[0]!.canonicalKey = "tmdb:87516";
    });
    expect(
      (await syncTmdbMovieCoversForAllMovies(undefined, fixture.dependencies))
        .updatedMovies,
    ).toBe(0);
    expect(fixture.movies[0]?.coverUrl).toBeNull();
  });
});

type RepairMovie = Movie & {
  tmdbMetadata: Pick<
    TmdbMetadata,
    "title" | "originalTitle" | "releaseDate" | "runtime"
  >;
  showings: Array<
    Pick<
      Showing,
      | "id"
      | "rawMovieName"
      | "cinemaId"
      | "dateTime"
      | "providerSessionId"
      | "sourceEvidence"
    >
  >;
};
function repairFixture() {
  const showing: RepairMovie["showings"][number] = {
    id: 11,
    rawMovieName: "Terminator 2",
    cinemaId: 10,
    dateTime: new Date("2026-12-01T18:00:00Z"),
    providerSessionId: "session-a",
    sourceEvidence: null,
  };
  const movies: RepairMovie[] = [
    {
      ...storedMovie({
        id: 1,
        name: "Contaminator",
        tmdbMovieId: 66664,
        canonicalKey: "tmdb:66664",
      }),
      tmdbMetadata: {
        title: "Contaminator",
        originalTitle: "Terminator 2",
        releaseDate: "1989-01-01",
        runtime: 90,
      },
      showings: [showing],
    },
    {
      ...storedMovie({
        id: 2,
        tmdbMovieId: 280,
        canonicalKey: "tmdb:280",
        coverUrl: "target-cover",
      }),
      tmdbMetadata: {
        title: "Terminator 2",
        originalTitle: "Terminator 2: Judgment Day",
        releaseDate: "1991-01-01",
        runtime: 137,
      },
      showings: [],
    },
    {
      ...storedMovie({ id: 3, tmdbMovieId: 11248, canonicalKey: "tmdb:11248" }),
      tmdbMetadata: {
        title: "Vaterland",
        originalTitle: "Fatherland",
        releaseDate: "1994-01-01",
        runtime: 100,
      },
      showings: [],
    },
    {
      ...storedMovie({
        id: 4,
        tmdbMovieId: 1437696,
        canonicalKey: "tmdb:1437696",
        coverUrl: "target-cover",
      }),
      tmdbMetadata: {
        title: "Vaterland",
        originalTitle: "Ojczyzna",
        releaseDate: "2026-01-01",
        runtime: 100,
      },
      showings: [],
    },
  ];
  const updateMovie = mock(async (_args: Prisma.MovieUpdateArgs) => ({}));
  const updateShowing = mock(async (_args: Prisma.ShowingUpdateManyArgs) => ({
    count: 1,
  }));
  const client = {
    movie: {
      findMany: async (args: { where: { tmdbMovieId: { in: number[] } } }) =>
        movies.filter((movie) =>
          args.where.tmdbMovieId.in.includes(movie.tmdbMovieId!),
        ),
      update: updateMovie,
    },
    showing: { updateMany: updateShowing },
    $transaction: mock(
      async (fn: (tx: unknown) => Promise<void>, options: unknown) => {
        expect(options).toEqual({ isolationLevel: "Serializable" });
        await fn(client);
      },
    ),
  };
  return {
    movies,
    showing,
    updateMovie,
    updateShowing,
    client: client as unknown as NonNullable<
      Parameters<typeof runAmbiguousTmdbRepairs>[0]
    >,
    transaction: client.$transaction,
  };
}

describe("ambiguous identity repair previews", () => {
  test("dry-run reads evidence and performs no writes or transaction", async () => {
    const fixture = repairFixture();
    await runAmbiguousTmdbRepairs(fixture.client);
    expect(fixture.updateMovie).not.toHaveBeenCalled();
    expect(fixture.updateShowing).not.toHaveBeenCalled();
    expect(fixture.transaction).not.toHaveBeenCalled();
  });

  test.each([
    { productionYear: 1989 },
    { tmdbId: 66664 },
    { productionYear: "1991" },
    { originalTitle: "Another film" },
    { runtimeMinutes: 90 },
    { director: "Unverified director" },
    { unknownClaim: true },
  ])(
    "structured conflicting or unverifiable evidence holds the complete mapping: %j",
    async (evidence) => {
      const fixture = repairFixture();
      fixture.showing.sourceEvidence = evidence;
      await runAmbiguousTmdbRepairs(fixture.client, true);
      // Only the independent Vaterland mapping can change; neither Terminator
      // showing ownership nor its aliases may be touched while evidence is held.
      expect(fixture.updateShowing.mock.calls).toEqual([
        [{ where: { movieId: 3, id: { in: [] } }, data: { movieId: 4 } }],
      ]);
      expect(fixture.updateMovie.mock.calls).toHaveLength(2);
    },
  );

  test("matching evidence is allowed, and same-time different sessions do not collide", async () => {
    const fixture = repairFixture();
    fixture.showing.sourceEvidence = {
      productionYear: 1991,
      tmdbId: 280,
      runtimeMinutes: 137,
      originalTitle: "Terminator 2: Judgment Day",
    };
    fixture.movies[1]!.showings.push({
      ...fixture.showing,
      id: 12,
      providerSessionId: "session-b",
    });
    await runAmbiguousTmdbRepairs(fixture.client, true);
    expect(fixture.transaction).toHaveBeenCalledTimes(1);
    expect(fixture.updateShowing.mock.calls[0]).toEqual([
      { where: { movieId: 1, id: { in: [11] } }, data: { movieId: 2 } },
    ]);
  });

  test.each(["session-a", ""])(
    "same-session target collision refuses all writes: %s",
    async (session) => {
      const fixture = repairFixture();
      fixture.showing.providerSessionId = session;
      fixture.movies[1]!.showings.push({ ...fixture.showing, id: 12 });
      await expect(
        runAmbiguousTmdbRepairs(fixture.client, true),
      ).rejects.toThrow("Duplicate target showings");
      expect(fixture.updateShowing).not.toHaveBeenCalled();
      expect(fixture.updateMovie).not.toHaveBeenCalled();
    },
  );

  test("explicit old year and other raw titles remain on the source film", async () => {
    const fixture = repairFixture();
    fixture.showing.rawMovieName = "Terminator 2 (1989)";
    fixture.movies[0]!.showings.push({
      ...fixture.showing,
      id: 12,
      rawMovieName: "Other film",
    });
    await runAmbiguousTmdbRepairs(fixture.client, true);
    expect(fixture.updateShowing.mock.calls[0]).toEqual([
      { where: { movieId: 1, id: { in: [] } }, data: { movieId: 2 } },
    ]);
  });

  test("canonical key mismatches refuse repair before writes", async () => {
    const fixture = repairFixture();
    fixture.movies[1]!.canonicalKey = "tmdb:66664";
    await expect(runAmbiguousTmdbRepairs(fixture.client, true)).rejects.toThrow(
      "Missing or unexpected stored metadata",
    );
    expect(fixture.updateMovie).not.toHaveBeenCalled();
    expect(fixture.updateShowing).not.toHaveBeenCalled();
  });
});
