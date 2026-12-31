import { createHash } from "node:crypto";

import type {
  ProviderCatalog,
  RawProviderMovie,
} from "@waslaeuftin/cinema-providers/server";
import type { Prisma, Showing } from "@waslaeuftin/db";
import type { IdentityChanges } from "@waslaeuftin/helpers/catalogUpdater/persistProviderShowings";
import type { TmdbMatchEvaluation } from "@waslaeuftin/types/TmdbMatchEvaluation";
import { isDanishProvider } from "@waslaeuftin/cinema-providers/server";
import {
  classifySneakTitle,
  formatTime,
  getScheduleTimeZone,
  getScreenedPerformance,
  normalizeMovieTitle,
  normalizePrefix,
  prepareMovieTitle,
} from "@waslaeuftin/core";
import { db } from "@waslaeuftin/db/client";
import { env } from "@waslaeuftin/env";
import {
  isEnglishLanguageProvider,
  isIrelandProvider,
} from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";
import { persistProviderShowings } from "@waslaeuftin/helpers/catalogUpdater/persistProviderShowings";
import { createS3Client } from "@waslaeuftin/helpers/fileStorage/createS3Client";
import { POSTER_UPLOAD_CONCURRENCY } from "@waslaeuftin/helpers/fileStorage/posterUploadConcurrency";
import { uploadTmdbPosterToS3 } from "@waslaeuftin/helpers/fileStorage/uploadTmdbPosterToS3";
import { upsertTmdbMetadata } from "@waslaeuftin/helpers/fileStorage/upsertTmdbMetadata";
import { RateLimitedQueue } from "@waslaeuftin/helpers/RateLimitedQueue";
import { fetchTmdbMovieDetails } from "@waslaeuftin/helpers/tmdb/fetchTmdbMovieDetails";
import {
  MOVIE_MATCHER_VERSION,
  TmdbMovieMatcher,
} from "@waslaeuftin/helpers/tmdb/TmdbMovieMatcher";
import { ResolvedMovie } from "@waslaeuftin/types/ResolvedMovie";
import { TmdbMatchEvaluationSchema } from "@waslaeuftin/types/TmdbMatchEvaluation";
import { UploadedCover } from "@waslaeuftin/types/UploadedCover";
import { MovieIdentityEvidenceSchema } from "@waslaeuftin/validators";

// Providers import in parallel but share film rows. Concurrent transactions
// would lock those rows in different orders and deadlock.
const catalogWrites = new RateLimitedQueue(1, 0);

const sourceKeyFor = (source: RawProviderMovie) =>
  JSON.stringify([
    source.cinemaId,
    source.provider ?? "unknown",
    source.providerFilmId ?? null,
    source.name,
    source.evidence?.productionYear,
    source.evidence?.originalTitle,
    source.evidence?.director,
    source.evidence?.runtimeMinutes,
    ...(source.evidence?.tmdbId ? [source.evidence.tmdbId] : []),
    ...(source.evidence?.edition ? [source.evidence.edition] : []),
    ...(source.evidence?.youtubeTrailerIds?.length
      ? [source.evidence.youtubeTrailerIds]
      : []),
    ...(source.evidence?.directorAlternatives?.length
      ? [source.evidence.directorAlternatives]
      : []),
    ...(source.evidence?.germanTheatricalReleaseDate
      ? [source.evidence.germanTheatricalReleaseDate]
      : []),
    ...(source.evidence?.officialTitleAliases?.length
      ? [source.evidence.officialTitleAliases]
      : []),
    ...(source.evidence?.cast ||
    source.evidence?.writers ||
    source.evidence?.filmPageUrl ||
    source.evidence?.catalogReleaseDate
      ? [
          {
            filmPageUrl: source.evidence.filmPageUrl,
            cast: source.evidence.cast,
            writers: source.evidence.writers,
            date: source.evidence.catalogReleaseDate,
          },
        ]
      : []),
  ]);

// More or fewer published names do not contradict a film. Different names do.
const castsAgree = (
  a: RawProviderMovie["evidence"],
  b: RawProviderMovie["evidence"],
) => {
  const [short, long] = [a?.cast ?? [], b?.cast ?? []].sort(
    (x, y) => x.length - y.length,
  );
  return short!.every((name) => long!.includes(name));
};

type CreateResolvedMovieParams = Pick<
  ResolvedMovie,
  "canonicalKey" | "name" | "normalizedTitle"
> &
  Partial<ResolvedMovie>;

const createResolvedMovie = (
  params: CreateResolvedMovieParams,
): ResolvedMovie => ({
  canonicalKey: params.canonicalKey,
  name: params.name,
  normalizedTitle: params.normalizedTitle,
  tmdbMovieId: params.tmdbMovieId ?? null,
  coverUrl: params.coverUrl ?? null,
  coverStorageKey: params.coverStorageKey ?? null,
  coverConfidence: params.coverConfidence ?? null,
  tmdbSearchFailedOn: params.tmdbSearchFailedOn ?? null,
});

export type ResolvePhase = "matching" | "tmdb" | "persisting";

export type ResolveProgressReporter = {
  assertActive?: () => void;
  assertOwner?: (tx: Prisma.TransactionClient) => Promise<void>;
  retryUnmatched?: boolean;
  onPhase: (phase: ResolvePhase, total: number) => Promise<void> | void;
  onProgress: (done: number) => Promise<void> | void;
};

export const resolveAndPersistCatalog = async (
  catalogs: ProviderCatalog[],
  progress?: ResolveProgressReporter,
  persistShowings?: (
    showings: Prisma.ShowingCreateManyInput[],
    activeCatalogs: ProviderCatalog[],
    changes: IdentityChanges,
  ) => ReturnType<typeof persistProviderShowings>,
) => {
  const sources = new Map<string, RawProviderMovie>();
  const allShowings: ProviderCatalog["showings"] = [];
  for (const catalog of catalogs) {
    const danish = isDanishProvider(catalog.provider);
    const english = danish || isEnglishLanguageProvider(catalog.provider);
    const market = danish
      ? { releaseMarket: "DK" }
      : isIrelandProvider(catalog.provider)
        ? { releaseMarket: "IE" }
        : english
          ? { releaseMarket: "GB" }
          : {};
    const timeZone = getScheduleTimeZone(
      danish
        ? "DENMARK"
        : isIrelandProvider(catalog.provider)
          ? "IRELAND"
          : english
            ? "UNITED_KINGDOM"
            : "GERMANY",
    );
    const observedAt = new Intl.DateTimeFormat(english ? "en-GB" : "de-DE", {
      timeZone,
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date());

    const movies = catalog.movies.map((movie) => ({
      ...movie,
      provider: movie.provider ?? catalog.provider ?? "unknown",
      evidence: MovieIdentityEvidenceSchema.parse({
        ...market,
        ...movie.evidence,
      }),
    }));
    const moviesBySourceTitle = new Map<string, typeof movies>();
    const seen = new Set<string>();
    for (const movie of movies) {
      const identity = sourceKeyFor(movie);
      // Some feeds repeat the same movie for every screening or day.
      if (seen.has(identity)) continue;
      seen.add(identity);
      sources.set(identity, movie);
      const key = JSON.stringify([movie.cinemaId, movie.provider, movie.name]);
      const group = moviesBySourceTitle.get(key) ?? [];
      group.push(movie);
      moviesBySourceTitle.set(key, group);
    }
    for (const showing of catalog.showings) {
      const provider = showing.provider ?? catalog.provider ?? "unknown";
      const associated = (
        moviesBySourceTitle.get(
          JSON.stringify([showing.cinemaId, provider, showing.movieName]),
        ) ?? []
      ).filter(
        (movie) =>
          !showing.providerFilmId ||
          showing.providerFilmId === movie.providerFilmId,
      );
      const movie = associated.length === 1 ? associated[0] : undefined;
      const source = {
        cinemaId: showing.cinemaId,
        name: showing.movieName,
        provider,
        providerFilmId: showing.providerFilmId ?? movie?.providerFilmId,
        evidence: MovieIdentityEvidenceSchema.parse({
          ...market,
          ...movie?.evidence,
          ...showing.evidence,
        }),
        evidenceUnavailable: movie?.evidenceUnavailable,
      };
      const booking = showing.sourceMetadata?.booking;
      const info = new Set(showing.showingAdditionalData);
      if (booking && typeof booking === "object") {
        if (
          "endsAt" in booking &&
          typeof booking.endsAt === "string" &&
          /(?:Z|[+-]\d\d:\d\d)$/.test(booking.endsAt) &&
          Date.parse(booking.endsAt) > showing.dateTime.getTime()
        )
          info.add(
            english
              ? `Ends: ${formatTime(booking.endsAt, timeZone)}`
              : `Ende: ${formatTime(booking.endsAt)} Uhr`,
          );
        const snapshot: string[] = [];
        if (
          "price" in booking &&
          typeof booking.price === "string" &&
          booking.price.trim()
        )
          snapshot.push(booking.price.trim());
        if ("soldOut" in booking && booking.soldOut === true)
          snapshot.push(english ? "Sold out" : "Ausverkauft");
        else {
          if ("bookable" in booking && typeof booking.bookable === "boolean")
            snapshot.push(
              english
                ? booking.bookable
                  ? "Book online"
                  : "Not bookable online"
                : booking.bookable
                  ? "Online buchbar"
                  : "Nicht online buchbar",
            );
          if (
            "reservable" in booking &&
            typeof booking.reservable === "boolean"
          )
            snapshot.push(
              english
                ? booking.reservable
                  ? "Reservations available"
                  : "No reservations"
                : booking.reservable
                  ? "Reservierbar"
                  : "Keine Reservierung",
            );
        }
        if (snapshot.length)
          info.add(
            `${snapshot.join(" · ")} (${english ? "As of" : "Stand"}: ${observedAt})`,
          );
      }
      allShowings.push({
        ...showing,
        showingAdditionalData: [...info],
        provider,
        providerFilmId: source.providerFilmId,
        evidence: source.evidence,
        sourceMetadata:
          movie?.sourceMetadata || showing.sourceMetadata
            ? {
                movie: movie?.sourceMetadata ?? {},
                showing: showing.sourceMetadata ?? {},
              }
            : undefined,
      });
      sources.set(sourceKeyFor(source), source);
    }
  }

  console.info(
    `[Resolver] Resolving ${sources.size} source identities from ${allShowings.length} showings`,
  );

  // Load only identities previously used by these source titles/venues.
  const lookupStarted = performance.now();
  const lookupHeap = process.memoryUsage().heapUsed;
  console.info(`[Resolver] Loading existing movies from database...`);
  // Many sessions share one evaluation. Collapse only identical decisions:
  // a newer invalid row must not mask an older valid decision or fallback.
  const requested = Array.from(
    sources.values(),
    ({ cinemaId, name, provider, providerFilmId }) => ({
      cinemaId,
      name,
      provider,
      providerFilmId,
    }),
  );
  const cacheRows = await db.$queryRaw<
    Pick<
      Showing,
      | "cinemaId"
      | "rawMovieName"
      | "sourceProvider"
      | "providerFilmId"
      | "movieId"
      | "sourceEvidence"
      | "matcherVersion"
      | "matchEvaluation"
      | "matchEvaluatedAt"
    >[]
  >`
    WITH requested AS (
      SELECT DISTINCT * FROM jsonb_to_recordset(${JSON.stringify(requested)}::jsonb)
        AS r("cinemaId" int, name text, provider text, "providerFilmId" text)
    )
    SELECT s."cinemaId", s."rawMovieName", s."sourceProvider", s."providerFilmId",
           s."movieId", s."sourceEvidence", s."matcherVersion", s."matchEvaluation",
           max(s."matchEvaluatedAt") AS "matchEvaluatedAt"
    FROM requested r JOIN "Showing" s ON s."cinemaId" = r."cinemaId"
      AND s."rawMovieName" = r.name AND coalesce(s."sourceProvider", 'unknown') = r.provider
      AND s."providerFilmId" IS NOT DISTINCT FROM r."providerFilmId"
    WHERE s."matchEvaluatedAt" IS NOT NULL AND s."matchEvaluation" IS NOT NULL
    GROUP BY 1,2,3,4,5,6,7,8
    ORDER BY "matchEvaluatedAt" DESC
  `;
  // A failed detail request says nothing about the film. Continue with the
  // evidence last evaluated for the same native film instead of a new identity.
  const missing = [...sources].filter(
    ([, source]) => source.evidenceUnavailable,
  );
  const storedEvidence = new Map<string, RawProviderMovie["evidence"]>();
  for (const row of missing.length ? cacheRows : []) {
    const evidence = MovieIdentityEvidenceSchema.safeParse(
      row.sourceEvidence ?? {},
    );
    if (!row.providerFilmId?.trim() || !evidence.success) continue;
    const native = sourceKeyFor({
      cinemaId: row.cinemaId,
      name: row.rawMovieName,
      provider: row.sourceProvider ?? "unknown",
      providerFilmId: row.providerFilmId,
    });
    // Rows are newest first. Earlier failures may have stored no evidence.
    if (!storedEvidence.has(native) && Object.keys(evidence.data).length)
      storedEvidence.set(native, evidence.data);
  }
  const restored = new Map<string, RawProviderMovie["evidence"]>();
  for (const [key, source] of missing) {
    const stored = storedEvidence.get(
      sourceKeyFor({ ...source, evidence: undefined }),
    );
    if (!stored) continue;
    const evidence = { ...stored, ...source.evidence };
    restored.set(key, evidence);
    sources.delete(key);
    sources.set(sourceKeyFor({ ...source, evidence }), { ...source, evidence });
  }
  if (restored.size)
    for (const showing of allShowings)
      showing.evidence =
        restored.get(sourceKeyFor({ ...showing, name: showing.movieName })) ??
        showing.evidence;
  const sourceKeys = Array.from(sources.keys());

  const dbMovies = await db.movie.findMany({
    where: { id: { in: [...new Set(cacheRows.map((row) => row.movieId))] } },
    select: {
      id: true,
      canonicalKey: true,
      name: true,
      normalizedTitle: true,
      tmdbMovieId: true,
      coverUrl: true,
      coverStorageKey: true,
      coverConfidence: true,
      tmdbSearchFailedOn: true,
    },
  });

  const dbMovieById = new Map(dbMovies.map((movie) => [movie.id, movie]));
  const cachedSources = new Map<
    string,
    {
      movie: (typeof dbMovies)[number];
      evaluation: TmdbMatchEvaluation;
      evaluatedAt: Date;
    }
  >();
  const confirmedSources = new Map<
    string,
    {
      movie: (typeof dbMovies)[number] | undefined;
      evaluation: TmdbMatchEvaluation;
      evaluatedAt: Date;
      matcherVersion: number | null;
    }
  >();
  // A later positive decision can cover only part of the programme. Retain
  // the evaluated fallback for remaining sessions on later imports.
  const fallbackIds = new Map<string, number>();
  // Newly supplied credits invalidate a decision, not the film's public URL.
  // Only bridge an unambiguous native film ID with unchanged prior evidence.
  const byNativeFilm = new Map<string, string | null>();
  for (const [key, source] of sources) {
    if (!source.providerFilmId?.trim()) continue;
    const native = sourceKeyFor({ ...source, evidence: {} });
    byNativeFilm.set(native, byNativeFilm.has(native) ? null : key);
  }
  const previousFallback = new Map<string, number | null>();
  const runtimeCorrections = new Map<string, Map<number, number | null>>();
  const established = new Map<
    string,
    {
      tmdbMovieId: number;
      preserve: {
        movieId: number;
        sourceEvidence: NonNullable<RawProviderMovie["evidence"]>;
        matchEvaluation: TmdbMatchEvaluation;
        matchEvaluatedAt: Date;
        matcherVersion: number | null;
      };
    }
  >();
  // Decisions whose evidence differs from the current source only in cast size.
  const castVariants = new Map<string, Set<string>>();
  for (const row of cacheRows) {
    const evidence = MovieIdentityEvidenceSchema.safeParse(
      row.sourceEvidence ?? {},
    );
    const evaluation = TmdbMatchEvaluationSchema.safeParse(row.matchEvaluation);
    const movie = dbMovieById.get(row.movieId);
    if (
      !evidence.success ||
      !evaluation.success ||
      !row.matchEvaluatedAt ||
      evaluation.data.requestedTitle !== row.rawMovieName
    )
      continue;
    const previousSource = {
      cinemaId: row.cinemaId,
      name: row.rawMovieName,
      provider: row.sourceProvider ?? "unknown",
      providerFilmId: row.providerFilmId ?? undefined,
      evidence: evidence.data,
    };
    const key = sourceKeyFor(previousSource);
    const currentKey = byNativeFilm.get(
      sourceKeyFor({ ...previousSource, evidence: {} }),
    );
    if (
      currentKey &&
      movie?.tmdbMovieId &&
      evaluation.data.acceptedCandidate?.tmdbMovieId === movie.tmdbMovieId &&
      !established.has(currentKey)
    ) {
      established.set(currentKey, {
        tmdbMovieId: movie.tmdbMovieId,
        preserve: {
          movieId: movie.id,
          sourceEvidence: evidence.data,
          matchEvaluation: evaluation.data,
          matchEvaluatedAt: row.matchEvaluatedAt,
          matcherVersion: row.matcherVersion,
        },
      });
    }
    if (currentKey && currentKey !== key) {
      const current = sources.get(currentKey)!;
      const sameCast = castsAgree(current.evidence, evidence.data);
      const cast = current.evidence?.cast;
      const compatible =
        sameCast &&
        sourceKeyFor({
          ...current,
          evidence: { ...current.evidence, ...evidence.data, cast },
        }) === currentKey;
      // A provider can correct a placeholder runtime. The old rejection must
      // identify the exact candidate and corroborate the same directing team.
      if (
        !compatible &&
        sameCast &&
        !evaluation.data.acceptedCandidate &&
        movie?.tmdbMovieId === null &&
        movie.canonicalKey.startsWith("source:") &&
        evidence.data.director &&
        evidence.data.director === current.evidence?.director &&
        current.evidence.runtimeMinutes &&
        evidence.data.runtimeMinutes &&
        sourceKeyFor({
          ...current,
          evidence: {
            ...current.evidence,
            ...evidence.data,
            cast,
            runtimeMinutes: current.evidence.runtimeMinutes,
          },
        }) === currentKey
      ) {
        const targets =
          runtimeCorrections.get(currentKey) ??
          new Map<number, number | null>();
        for (const candidate of evaluation.data.rejectedCandidates ?? []) {
          if (
            !candidate.runtimeConflict ||
            candidate.directorConflict ||
            candidate.titleConflict ||
            !candidate.observedDirectors.length
          )
            continue;
          const prior = targets.get(candidate.tmdbMovieId);
          targets.set(
            candidate.tmdbMovieId,
            prior === undefined || prior === movie.id ? movie.id : null,
          );
        }
        runtimeCorrections.set(currentKey, targets);
      }
      if (
        sameCast &&
        sourceKeyFor({
          ...previousSource,
          evidence: { ...evidence.data, cast },
        }) === currentKey
      )
        castVariants.set(
          currentKey,
          (castVariants.get(currentKey) ?? new Set()).add(key),
        );
      const prior = previousFallback.get(currentKey);
      previousFallback.set(
        currentKey,
        compatible &&
          !evaluation.data.acceptedCandidate &&
          movie?.tmdbMovieId === null &&
          movie.canonicalKey.startsWith("source:") &&
          (prior === undefined || prior === movie.id)
          ? movie.id
          : null,
      );
    }
    if (
      !evaluation.data.acceptedCandidate &&
      movie?.tmdbMovieId === null &&
      movie.canonicalKey.startsWith("source:")
    )
      fallbackIds.set(key, movie.id);
    const previous = confirmedSources.get(key);
    if (
      !previous ||
      row.matchEvaluatedAt > previous.evaluatedAt ||
      (row.matchEvaluatedAt.getTime() === previous.evaluatedAt.getTime() &&
        !evaluation.data.acceptedCandidate)
    )
      confirmedSources.set(key, {
        movie:
          (evaluation.data.acceptedCandidate?.tmdbMovieId ?? null) ===
          movie?.tmdbMovieId
            ? movie
            : undefined,
        evaluation: evaluation.data,
        evaluatedAt: row.matchEvaluatedAt,
        matcherVersion: row.matcherVersion,
      });
  }
  for (const [key, id] of previousFallback) {
    if (id && !fallbackIds.has(key)) fallbackIds.set(key, id);
  }
  // A longer or shorter cast list must not undo a confirmed film. Abstentions are searched
  // again, and a newer abstention still vetoes an older match.
  for (const [key, variants] of castVariants) {
    if (confirmedSources.has(key)) continue;
    const latest = [...variants]
      .flatMap((variant) => confirmedSources.get(variant) ?? [])
      .sort(
        (a, b) =>
          b.evaluatedAt.getTime() - a.evaluatedAt.getTime() ||
          Number(Boolean(a.evaluation.acceptedCandidate)) -
            Number(Boolean(b.evaluation.acceptedCandidate)),
      )[0];
    if (latest?.evaluation.acceptedCandidate) confirmedSources.set(key, latest);
  }
  // Select the latest valid decision before applying TTL/version rules. In
  // particular, an expired negative must still veto an older positive fallback.
  for (const [key, decision] of confirmedSources) {
    const maxAge =
      (decision.evaluation.acceptedCandidate ? 7 : 1) * 24 * 60 * 60 * 1000;
    if (
      !decision.movie ||
      decision.matcherVersion !== MOVIE_MATCHER_VERSION ||
      decision.evaluation.threshold !== env.TMDB_MIN_CONFIDENCE_SCORE ||
      Date.now() - decision.evaluatedAt.getTime() > maxAge
    )
      continue;
    cachedSources.set(key, { ...decision, movie: decision.movie });
  }

  // Cinfinity's GraphQL Movie ID spans venues. Other feeds may use local
  // numbers. Share only fresh decisions among identical inputs in this batch;
  // a venue's own decision (including an expired negative) always wins.
  const cinfinityGroups = new Map<string, string[]>();
  for (const [key, source] of sources) {
    if (source.provider !== "Cinfinity" || !source.providerFilmId?.trim())
      continue;
    const film = JSON.stringify([
      source.providerFilmId,
      source.name,
      source.evidence,
    ]);
    const group = cinfinityGroups.get(film) ?? [];
    group.push(key);
    cinfinityGroups.set(film, group);
  }
  for (const group of cinfinityGroups.values()) {
    if (group.length < 2) continue;
    const known = group.filter((key) => confirmedSources.has(key));
    const cached = known[0] && cachedSources.get(known[0]);
    if (
      !cached ||
      !cached.evaluation.acceptedCandidate ||
      known.some((key) => cachedSources.get(key)?.movie.id !== cached.movie.id)
    )
      continue;
    // Permission to promote a fallback belongs to one cinema, never the film.
    const { approvedFallbackMovieId: _approval, ...evaluation } =
      cached.evaluation;
    for (const key of group)
      if (!confirmedSources.has(key))
        cachedSources.set(key, { ...cached, evaluation });
  }

  console.info(
    `[Resolver] Loaded ${dbMovies.length} existing movies from database`,
    {
      cacheRows: cacheRows.length,
      lookupMs: Math.round(performance.now() - lookupStarted),
      heapDeltaBytes: process.memoryUsage().heapUsed - lookupHeap,
    },
  );

  // ─── Phase 2: Match raw titles to existing database movies or mark as new ──
  const matcher = new TmdbMovieMatcher();
  const s3Client = createS3Client();
  const normalizedPrefix = normalizePrefix(env.S3_MOVIE_COVERS_PREFIX);
  const uploadedPosterCache = new Map<string, Promise<UploadedCover>>();

  // Map: provider/cinema/film/evidence context -> ResolvedMovie
  const resolutionBySourceKey = new Map<string, ResolvedMovie>();
  // Map: canonicalKey -> ResolvedMovie (deduplicated)
  const canonicalMovieMap = new Map<string, ResolvedMovie>();
  const decisions = new Map<
    string,
    {
      evaluation: TmdbMatchEvaluation;
      evaluatedAt: Date;
      matcherVersion?: number | null;
    }
  >();

  // Track which movies need TMDB data
  const moviesToFetchTmdbData = new Set<string>(); // source keys

  const resolveWithFallback = (sourceKey: string): ResolvedMovie => {
    const source = sources.get(sourceKey)!;
    const rawTitle = source.name;
    const releaseYear =
      rawTitle.match(/\((?:19|20)\d{2}\)/)?.[0] ??
      (source.evidence?.productionYear
        ? `(${source.evidence.productionYear})`
        : undefined);
    const normalizedForFallback =
      getScreenedPerformance(rawTitle) ||
      classifySneakTitle(rawTitle).isUnannounced
        ? prepareMovieTitle(rawTitle)
        : [normalizeMovieTitle(rawTitle).normalizedTitle, releaseYear]
            .filter(Boolean)
            .join(" ");
    const fallbackId = fallbackIds.get(sourceKey);
    const canonicalKey =
      (fallbackId ? dbMovieById.get(fallbackId)?.canonicalKey : undefined) ??
      `source:${createHash("sha256").update(sourceKey).digest("hex")}`;

    const existingByCanonicalKey = canonicalMovieMap.get(canonicalKey);
    if (existingByCanonicalKey) {
      resolutionBySourceKey.set(sourceKey, existingByCanonicalKey);
      return existingByCanonicalKey;
    }

    const resolved = createResolvedMovie({
      canonicalKey,
      name: normalizedForFallback || rawTitle,
      normalizedTitle: normalizedForFallback || rawTitle,
      tmdbSearchFailedOn: new Date(),
    });

    resolutionBySourceKey.set(sourceKey, resolved);
    canonicalMovieMap.set(canonicalKey, resolved);

    return resolved;
  };

  let tmdbMatched = 0;
  let tmdbUnmatched = 0;
  const deferredCinemaIds = new Set<number>();

  console.info(`[Resolver] Phase 2: Matching raw titles to database movies...`);
  await progress?.onPhase("matching", sourceKeys.length);

  for (const [index, sourceKey] of sourceKeys.entries()) {
    const source = sources.get(sourceKey)!;
    console.info(
      `[Resolver] [${index + 1}/${sourceKeys.length}] Matching: "${source.name}"`,
    );
    if (classifySneakTitle(source.name).isUnannounced) {
      resolveWithFallback(sourceKey);
      decisions.set(sourceKey, {
        evaluatedAt: new Date(),
        evaluation: {
          requestedTitle: source.name,
          normalizedTitle: normalizeMovieTitle(source.name).normalizedTitle,
          threshold: env.TMDB_MIN_CONFIDENCE_SCORE,
          bestCandidate: null,
          acceptedCandidate: null,
          decisionReason: "unannounced-screening",
          candidates: [],
        },
      });
      tmdbUnmatched++;
      continue;
    }
    const cached = cachedSources.get(sourceKey);
    if (
      cached &&
      (cached.evaluation.acceptedCandidate || !progress?.retryUnmatched)
    ) {
      const resolved = createResolvedMovie(cached.movie);
      resolutionBySourceKey.set(sourceKey, resolved);
      canonicalMovieMap.set(resolved.canonicalKey, resolved);
      decisions.set(sourceKey, {
        evaluation: cached.evaluation,
        evaluatedAt: cached.evaluatedAt,
      });
      if (cached.evaluation.acceptedCandidate) tmdbMatched++;
      else tmdbUnmatched++;
      continue;
    }
    // Legacy title-only rows cannot establish the identity of this source.
    moviesToFetchTmdbData.add(sourceKey);
  }

  await progress?.onProgress(sourceKeys.length);

  // ─── Phase 3: Fetch TMDB data only for new or incomplete movies ──────────
  console.info(
    `[Resolver] Phase 3: Fetching TMDB data for ${moviesToFetchTmdbData.size} movies`,
  );

  let newMoviesCreated = 0;

  // Phase 3a: Evaluate TMDB titles in batches (respects rate limiting)
  const pendingSourceKeys = Array.from(moviesToFetchTmdbData);
  const TMDB_BATCH_SIZE = 10; // Process 10 titles at a time with the internal rate limiter
  const allEvaluationResults: PromiseSettledResult<{
    sourceKey: string;
    evaluation: Awaited<ReturnType<typeof matcher.evaluate>>;
  }>[] = [];
  const evaluationsByEvidence = new Map<string, Promise<TmdbMatchEvaluation>>();

  console.info(
    `[Resolver] Executing ${pendingSourceKeys.length} TMDB evaluations in batches (max 10 per batch)...`,
  );

  await progress?.onPhase("tmdb", pendingSourceKeys.length);

  for (let i = 0; i < pendingSourceKeys.length; i += TMDB_BATCH_SIZE) {
    progress?.assertActive?.();
    const batchSourceKeys = pendingSourceKeys.slice(i, i + TMDB_BATCH_SIZE);
    const batchProgress = `${Math.min(i + TMDB_BATCH_SIZE, pendingSourceKeys.length)}/${pendingSourceKeys.length}`;

    console.info(`[Resolver] Batch progress: ${batchProgress}`);

    const batchPromises = batchSourceKeys.map((sourceKey) => {
      const source = sources.get(sourceKey)!;
      const key = JSON.stringify([source.name, source.evidence]);
      let evaluation = evaluationsByEvidence.get(key);
      if (!evaluation) {
        evaluation = matcher.evaluate(source.name, source.evidence);
        evaluationsByEvidence.set(key, evaluation);
      }
      return evaluation.then((evaluation) => ({ sourceKey, evaluation }));
    });

    const batchResults = await Promise.allSettled(batchPromises);
    progress?.assertActive?.();
    allEvaluationResults.push(...batchResults);
    await progress?.onProgress(allEvaluationResults.length);
  }

  // Fetch accepted TMDB keys together instead of loading the entire movie table.
  const acceptedIds = [
    ...new Set(
      allEvaluationResults.flatMap((result) =>
        result.status === "fulfilled" &&
        result.value.evaluation.acceptedCandidate
          ? [result.value.evaluation.acceptedCandidate.tmdbMovieId]
          : [],
      ),
    ),
  ];
  const dbMovieByTmdbId = new Map<number, (typeof dbMovies)[number]>();
  if (acceptedIds.length) {
    const matchedMovies = await db.movie.findMany({
      where: { tmdbMovieId: { in: acceptedIds } },
    });
    for (const movie of matchedMovies)
      if (movie.tmdbMovieId) dbMovieByTmdbId.set(movie.tmdbMovieId, movie);
  }

  // Phase 3b: Start poster uploads for new TMDB matches in parallel; the
  // sequential processing below only awaits them.
  const posterUploadQueue = new RateLimitedQueue(POSTER_UPLOAD_CONCURRENCY, 0);
  const posterUploads = new Map<number, Promise<UploadedCover | null>>();

  for (const evaluationResult of allEvaluationResults) {
    if (evaluationResult.status === "rejected") continue;

    const match = evaluationResult.value.evaluation.acceptedCandidate;
    if (
      !match?.posterPath ||
      dbMovieByTmdbId.has(match.tmdbMovieId) ||
      posterUploads.has(match.tmdbMovieId)
    ) {
      continue;
    }

    posterUploads.set(
      match.tmdbMovieId,
      posterUploadQueue
        .run(() =>
          uploadTmdbPosterToS3(
            s3Client,
            match.title,
            match,
            normalizedPrefix,
            uploadedPosterCache,
            progress?.assertActive,
          ),
        )
        .catch(() => {
          console.warn(
            `[Resolver] Could not upload poster for ${match.tmdbMovieId}`,
          );
          return null;
        }),
    );
  }

  // Phase 3c: Process evaluation results sequentially
  for (const [index, evaluationResult] of allEvaluationResults.entries()) {
    progress?.assertActive?.();
    const sourceKey = pendingSourceKeys[index]!;
    const source = sources.get(sourceKey)!;
    const rawTitle = source.name;

    if (evaluationResult.status === "rejected") {
      console.warn(
        `[Resolver] [${index + 1}/${allEvaluationResults.length}] TMDB evaluation failed for "${rawTitle}"`,
      );
      const confirmed = confirmedSources.get(sourceKey);
      if (!confirmed?.movie || !confirmed.evaluation.acceptedCandidate) {
        if (
          persistShowings ||
          catalogs.some((catalog) => catalog.cinemaSourceKeys)
        ) {
          deferredCinemaIds.add(source.cinemaId);
          continue;
        }
        // Legacy append-only callers cannot withdraw or replace an identity.
        resolveWithFallback(sourceKey);
        tmdbUnmatched++;
        continue;
      }
      const resolved = createResolvedMovie(confirmed.movie);
      resolutionBySourceKey.set(sourceKey, resolved);
      canonicalMovieMap.set(resolved.canonicalKey, resolved);
      decisions.set(sourceKey, {
        evaluation: confirmed.evaluation,
        evaluatedAt: confirmed.evaluatedAt,
        matcherVersion: confirmed.matcherVersion,
      });
      tmdbMatched++;
      continue;
    }

    const { evaluation } = evaluationResult.value;
    decisions.set(sourceKey, { evaluation, evaluatedAt: new Date() });
    const normalizedTitle = normalizeMovieTitle(rawTitle).normalizedTitle;
    const releaseYear =
      rawTitle.match(/\((?:19|20)\d{2}\)/)?.[0] ??
      (source.evidence?.productionYear
        ? `(${source.evidence.productionYear})`
        : undefined);

    console.info(
      `[Resolver] [${index + 1}/${allEvaluationResults.length}] Processing TMDB result for: "${rawTitle}"`,
    );

    if (evaluation.acceptedCandidate) {
      const match = evaluation.acceptedCandidate;

      // ─── Phase 3d: Re-check against database with TMDB ID ─────────────────
      const dbMatchByTmbd = dbMovieByTmdbId.get(match.tmdbMovieId);

      if (dbMatchByTmbd) {
        // TMDB ID already exists in database
        const resolved = createResolvedMovie({
          ...dbMatchByTmbd,
          tmdbSearchFailedOn: null,
        });

        resolutionBySourceKey.set(sourceKey, resolved);
        canonicalMovieMap.set(dbMatchByTmbd.canonicalKey, resolved);

        console.info(
          `[Resolver]   → TMDB ID found in DB (better match): "${dbMatchByTmbd.name}"`,
        );
        tmdbMatched++;
        continue;
      }

      // New movie with TMDB match - fetch and upload
      const canonicalKey = `tmdb:${match.tmdbMovieId}`;

      // Check if we already processed this TMDB ID in this run
      const existing = canonicalMovieMap.get(canonicalKey);
      if (existing) {
        resolutionBySourceKey.set(sourceKey, existing);
        tmdbMatched++;
        console.info(
          `[Resolver]   → TMDB hit (cached): ${match.title} (${match.tmdbMovieId}) conf=${match.confidence.toFixed(3)}`,
        );
        continue;
      }

      // Fetch details & upload cover
      let coverUrl: string | null = null;
      let coverStorageKey: string | null = null;
      let tmdbMetadataStored = false;
      let canonicalTitle = match.title;

      try {
        const details = await fetchTmdbMovieDetails(match.tmdbMovieId);
        // English listings use their own title. Keep the shared record German even
        // when the first search for this movie was in English.
        if (source.evidence?.releaseMarket && details.title)
          canonicalTitle = details.title;
        const assertOwner = progress?.assertOwner;
        if (assertOwner) {
          await db.$transaction(async (tx) => {
            await assertOwner(tx);
            await upsertTmdbMetadata(details, tx);
          });
        } else await upsertTmdbMetadata(details);
        tmdbMetadataStored = true;
      } catch {
        progress?.assertActive?.();
        console.warn(
          `[Resolver] Could not fetch/store TMDB metadata for ${match.tmdbMovieId}`,
        );
      }

      const uploaded = await posterUploads.get(match.tmdbMovieId);
      if (uploaded) {
        coverUrl = uploaded.publicUrl;
        coverStorageKey = uploaded.objectKey;
      }

      const resolved = createResolvedMovie({
        canonicalKey,
        name: canonicalTitle,
        normalizedTitle: releaseYear
          ? `${normalizedTitle} ${releaseYear}`
          : normalizedTitle,
        tmdbMovieId: tmdbMetadataStored ? match.tmdbMovieId : null,
        coverUrl,
        coverStorageKey,
        coverConfidence: match.confidence,
      });

      resolutionBySourceKey.set(sourceKey, resolved);
      canonicalMovieMap.set(canonicalKey, resolved);

      tmdbMatched++;
      newMoviesCreated++;
      console.info(
        `[Resolver]   → TMDB matched (new): "${match.title}" (${match.tmdbMovieId}) conf=${match.confidence.toFixed(3)}`,
      );
    } else {
      // No TMDB match found
      const existingResolution = resolutionBySourceKey.get(sourceKey);

      if (existingResolution && existingResolution.tmdbMovieId === null) {
        // Already resolved with fallback
        console.info(
          `[Resolver]   → No TMDB match, using fallback: "${existingResolution.name}"`,
        );
      } else {
        resolveWithFallback(sourceKey);

        console.info(
          `[Resolver]   → No TMDB match, using fallback: "${resolutionBySourceKey.get(sourceKey)?.name}"`,
        );
      }

      tmdbUnmatched++;
    }
  }

  console.info(
    `[Resolver] TMDB resolution complete: ${newMoviesCreated} new movies, ${tmdbMatched} TMDB matched, ${tmdbUnmatched} fallback)`,
  );

  // ─── Phase 4: Persist to database ────────────────────────────────────────
  console.info(`[Resolver] Phase 4: Writing to database...`);
  await progress?.onPhase("persisting", 0);

  // A failed identity makes only its cinema incomplete. Remove its coverage and
  // freshness from the same catalogs the runner inspects after persistence.
  for (const catalog of catalogs) {
    const affected = new Set([
      ...(catalog.fetchedCinemaIds ?? []),
      ...catalog.movies.map((movie) => movie.cinemaId),
      ...catalog.showings.map((showing) => showing.cinemaId),
    ]);
    const failed = [...deferredCinemaIds].filter((id) => affected.has(id));
    if (!failed.length) continue;
    catalog.failedCinemaIds = [
      ...new Set([...(catalog.failedCinemaIds ?? []), ...failed]),
    ];
    catalog.fetchedCinemaIds = catalog.fetchedCinemaIds?.filter(
      (id) => !deferredCinemaIds.has(id),
    );
    catalog.completeCinemaPrograms = catalog.completeCinemaPrograms?.filter(
      (window) => !deferredCinemaIds.has(window.cinemaId),
    );
  }
  const activeCatalogs = catalogs.map((catalog) => ({
    ...catalog,
    movies: catalog.movies.filter(
      (movie) => !deferredCinemaIds.has(movie.cinemaId),
    ),
    showings: catalog.showings.filter(
      (showing) => !deferredCinemaIds.has(showing.cinemaId),
    ),
  }));
  const activeShowings = allShowings.filter(
    (showing) => !deferredCinemaIds.has(showing.cinemaId),
  );
  const activeKeys = new Set(
    [...sources].flatMap(([key, source]) =>
      deferredCinemaIds.has(source.cinemaId)
        ? []
        : [resolutionBySourceKey.get(key)?.canonicalKey],
    ),
  );
  for (const key of canonicalMovieMap.keys())
    if (!activeKeys.has(key)) canonicalMovieMap.delete(key);

  const movieIdByCanonicalKey = new Map<string, number>();
  const canonicalMoviesList = Array.from(canonicalMovieMap.values());
  const BATCH_SIZE_UPSERT = 10;
  const requestedTmdbMovieIds = Array.from(
    new Set(
      canonicalMoviesList
        .map((movie) => movie.tmdbMovieId)
        .filter((tmdbMovieId): tmdbMovieId is number => tmdbMovieId !== null),
    ),
  );
  const storedTmdbMovieIds =
    requestedTmdbMovieIds.length > 0
      ? new Set(
          (
            await db.tmdbMetadata.findMany({
              where: { tmdbId: { in: requestedTmdbMovieIds } },
              select: { tmdbId: true },
            })
          ).map((metadata) => metadata.tmdbId),
        )
      : new Set<number>();

  for (let i = 0; i < canonicalMoviesList.length; i += BATCH_SIZE_UPSERT) {
    const batch = canonicalMoviesList.slice(i, i + BATCH_SIZE_UPSERT);
    const writeBatch = async (tx: Prisma.TransactionClient) => {
      await progress?.assertOwner?.(tx);
      return Promise.all(
        batch.map((canonicalMovie) => {
          const tmdbMovieId =
            canonicalMovie.tmdbMovieId === null ||
            storedTmdbMovieIds.has(canonicalMovie.tmdbMovieId)
              ? canonicalMovie.tmdbMovieId
              : null;

          if (canonicalMovie.tmdbMovieId !== null && tmdbMovieId === null) {
            console.warn(
              `[Resolver]   → Warning: TMDB metadata ${canonicalMovie.tmdbMovieId} is missing; storing movie without TMDB foreign key`,
            );
          }

          return tx.movie.upsert({
            where: { canonicalKey: canonicalMovie.canonicalKey },
            update: {
              name: canonicalMovie.name,
              normalizedTitle: canonicalMovie.normalizedTitle,
              // A source-local lookup can miss an existing film at another cinema.
              // Unavailable enrichment must not clear its poster or TMDB relation.
              coverUrl: canonicalMovie.coverUrl ?? undefined,
              coverStorageKey: canonicalMovie.coverStorageKey ?? undefined,
              coverConfidence: canonicalMovie.coverConfidence ?? undefined,
              tmdbMovieId: tmdbMovieId ?? undefined,
              tmdbSearchFailedOn: canonicalMovie.tmdbSearchFailedOn,
            },
            create: {
              canonicalKey: canonicalMovie.canonicalKey,
              name: canonicalMovie.name,
              normalizedTitle: canonicalMovie.normalizedTitle,
              coverUrl: canonicalMovie.coverUrl,
              coverStorageKey: canonicalMovie.coverStorageKey,
              coverConfidence: canonicalMovie.coverConfidence,
              tmdbMovieId,
              tmdbSearchFailedOn: canonicalMovie.tmdbSearchFailedOn,
            },
            select: { id: true, canonicalKey: true },
          });
        }),
      );
    };

    const batchResult = await catalogWrites.run(() =>
      progress?.assertOwner ? db.$transaction(writeBatch) : writeBatch(db),
    );
    for (const movie of batchResult) {
      movieIdByCanonicalKey.set(movie.canonicalKey, movie.id);
    }
  }

  console.info(
    `[Resolver] Upserted ${movieIdByCanonicalKey.size} canonical movies`,
  );

  // Create all showings
  const showingData: Prisma.ShowingCreateManyInput[] = [];
  const changes: IdentityChanges = new Map();

  for (const showing of activeShowings) {
    const sourceKey = sourceKeyFor({ ...showing, name: showing.movieName });
    const resolved = resolutionBySourceKey.get(sourceKey);
    if (!resolved) {
      console.warn(
        `[Resolver] No resolution for showing movie name: "${showing.movieName}"`,
      );
      continue;
    }

    const movieId = movieIdByCanonicalKey.get(resolved.canonicalKey);
    if (!movieId) {
      console.warn(
        `[Resolver] No movie ID for canonical key: "${resolved.canonicalKey}"`,
      );
      continue;
    }

    // Automatically combine existing additional data with any tags parsed from the movie title
    const extractedTags = normalizeMovieTitle(showing.movieName).tags;

    const combinedAdditionalData = [
      ...new Set([...(showing.showingAdditionalData ?? []), ...extractedTags]),
    ];

    const decision = decisions.get(sourceKey);
    const row: Prisma.ShowingCreateManyInput = {
      cinemaId: showing.cinemaId,
      movieId,
      rawMovieName: showing.movieName,
      isListed: true,
      dateTime: showing.dateTime,
      bookingUrl: showing.bookingUrl ?? null,
      showingAdditionalData: combinedAdditionalData,
      sourceProvider: showing.provider,
      providerFilmId: showing.providerFilmId ?? null,
      providerSessionId: showing.providerSessionId,
      sourceMetadata: showing.sourceMetadata
        ? (JSON.parse(
            JSON.stringify(showing.sourceMetadata),
          ) as Prisma.InputJsonObject)
        : undefined,
      sourceEvidence: showing.evidence ?? {},
      matcherVersion: decision
        ? decision.matcherVersion === undefined
          ? MOVIE_MATCHER_VERSION
          : decision.matcherVersion
        : null,
      matchEvaluatedAt: decision?.evaluatedAt ?? null,
      matchEvaluation: decision?.evaluation,
    };
    showingData.push(row);
    // Preserve the original decision and timestamp, never cache an abstention
    // as a positive match. Persistence still verifies the exact occupied session.
    const prior = established.get(sourceKey);
    const evaluation = decision?.evaluation;
    const rejected = evaluation?.rejectedCandidates?.find(
      (candidate) => candidate.tmdbMovieId === prior?.tmdbMovieId,
    );
    if (
      prior &&
      evaluation &&
      !evaluation.acceptedCandidate &&
      !resolved.tmdbMovieId &&
      (!showing.evidence?.tmdbId ||
        showing.evidence.tmdbId === prior.tmdbMovieId) &&
      !rejected?.directorConflict &&
      !rejected?.titleConflict &&
      (evaluation.decisionReason === "insufficient-evidence" ||
        // Only a director or title conflict speaks against the known film.
        evaluation.decisionReason === "identity-evidence-conflict")
    ) {
      changes.set(row, { preserve: prior.preserve });
    }
    const strongMatch =
      evaluation?.decisionReason === "matched" &&
      (evaluation.acceptedCandidate?.confidence ?? 0) >=
        Math.max(0.9, evaluation.threshold) &&
      row.matcherVersion === MOVIE_MATCHER_VERSION;
    const fallbackId =
      fallbackIds.get(sourceKey) ??
      (strongMatch && resolved.tmdbMovieId
        ? runtimeCorrections.get(sourceKey)?.get(resolved.tmdbMovieId)
        : undefined);
    const confirmed = confirmedSources.get(sourceKey);
    if (
      fallbackId &&
      resolved.tmdbMovieId &&
      (progress?.retryUnmatched ||
        strongMatch ||
        (confirmed?.evaluation.approvedFallbackMovieId === fallbackId &&
          confirmed.movie?.tmdbMovieId === resolved.tmdbMovieId)) &&
      storedTmdbMovieIds.has(resolved.tmdbMovieId) &&
      decision?.evaluation.acceptedCandidate?.tmdbMovieId ===
        resolved.tmdbMovieId
    ) {
      row.matchEvaluation = {
        ...decision.evaluation,
        approvedFallbackMovieId: fallbackId,
      };
      changes.set(row, { promoteFrom: fallbackId });
    }
  }

  if (showingData.length !== activeShowings.length)
    throw new Error("Cannot refresh an unresolved cinema programme");
  const { createdCount, heldShowings, identityHolds } = await catalogWrites.run(
    () =>
      persistShowings
        ? persistShowings(showingData, activeCatalogs, changes)
        : persistProviderShowings(
            activeCatalogs,
            showingData,
            progress?.assertOwner,
            changes,
          ),
  );

  console.info(
    `[Resolver] Created ${createdCount} new showings (${showingData.length - createdCount - heldShowings} refreshed or skipped, ${heldShowings} identity changes held for review)`,
  );

  return {
    canonicalMovies: canonicalMovieMap.size,
    totalShowings: createdCount,
    heldShowings,
    identityHolds,
    tmdbMatched,
    tmdbUnmatched,
    staleMoviesDeleted: 0,
  };
};
