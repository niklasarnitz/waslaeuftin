import type { UploadedCover } from "@waslaeuftin/types/UploadedCover";
import { normalizePrefix } from "@waslaeuftin/core";
import { db } from "@waslaeuftin/db/client";
import { env } from "@waslaeuftin/env";
import { assertBucketAccessible } from "@waslaeuftin/helpers/fileStorage/assertBucketAccessible";
import { createS3Client } from "@waslaeuftin/helpers/fileStorage/createS3Client";
import { POSTER_UPLOAD_CONCURRENCY } from "@waslaeuftin/helpers/fileStorage/posterUploadConcurrency";
import { uploadTmdbPosterToS3 } from "@waslaeuftin/helpers/fileStorage/uploadTmdbPosterToS3";
import { RateLimitedQueue } from "@waslaeuftin/helpers/RateLimitedQueue";
import { fetchTmdbMovieDetails } from "@waslaeuftin/helpers/tmdb/fetchTmdbMovieDetails";
import { TmdbMovieMatcher } from "@waslaeuftin/helpers/tmdb/TmdbMovieMatcher";

type SyncMovieCoversResult = {
  consideredMovies: number;
  updatedMovies: number;
  skippedExistingCover: number;
  skippedNoPoster: number;
  skippedNoTmdbMatch: number;
  skippedLowConfidence: number;
  failedUploads: number;
};

type CoverSyncDependencies = {
  movie: Pick<typeof db.movie, "findMany" | "updateMany">;
  fetchDetails: typeof fetchTmdbMovieDetails;
  evaluate: TmdbMovieMatcher["evaluate"];
  createClient: typeof createS3Client;
  assertBucket: typeof assertBucketAccessible;
  uploadPoster: typeof uploadTmdbPosterToS3;
  prefix: string;
};

export const syncTmdbMovieCoversForAllMovies = async (
  options?: {
    forceRefreshExistingCovers?: boolean;
  },
  dependencies?: CoverSyncDependencies,
): Promise<SyncMovieCoversResult> => {
  const matcher = new TmdbMovieMatcher();
  dependencies ??= {
    movie: db.movie,
    fetchDetails: fetchTmdbMovieDetails,
    evaluate: (title, evidence) => matcher.evaluate(title, evidence),
    createClient: createS3Client,
    assertBucket: assertBucketAccessible,
    uploadPoster: uploadTmdbPosterToS3,
    prefix: env.S3_MOVIE_COVERS_PREFIX,
  };
  const s3Client = dependencies.createClient();
  const normalizedPrefix = normalizePrefix(dependencies.prefix);
  await dependencies.assertBucket(s3Client);

  const result: SyncMovieCoversResult = {
    consideredMovies: 0,
    updatedMovies: 0,
    skippedExistingCover: 0,
    skippedNoPoster: 0,
    skippedNoTmdbMatch: 0,
    skippedLowConfidence: 0,
    failedUploads: 0,
  };
  const workQueue = new RateLimitedQueue(POSTER_UPLOAD_CONCURRENCY, 0);
  const pageSize = 200;
  let after: number | undefined;
  for (;;) {
    const uploadedPosterCache = new Map<string, Promise<UploadedCover>>();
    const page = await dependencies.movie.findMany({
      where: { id: { gt: after } },
      orderBy: { id: "asc" },
      take: pageSize,
      select: {
        id: true,
        name: true,
        coverUrl: true,
        tmdbMovieId: true,
        canonicalKey: true,
      },
    });
    result.consideredMovies += page.length;
    const moviesToProcess = page.filter(
      (movie) => options?.forceRefreshExistingCovers || !movie.coverUrl,
    );
    result.skippedExistingCover += page.length - moviesToProcess.length;

    await Promise.all(
      moviesToProcess.map((movie) =>
        workQueue.run(async () => {
          const canonicalId = movie.canonicalKey.startsWith("tmdb:")
            ? Number(movie.canonicalKey.slice(5))
            : null;
          // Audit stored IDs read-only. Inconsistent identities need a separate
          // reviewed repair, never a title search or a merge during cover care.
          if (
            canonicalId !== null &&
            (!Number.isSafeInteger(canonicalId) ||
              canonicalId <= 0 ||
              (movie.tmdbMovieId !== null && movie.tmdbMovieId !== canonicalId))
          ) {
            result.skippedNoTmdbMatch += 1;
            console.warn(
              `[TMDB Cover Sync] Conflicting identity for movie ${movie.id}; held for review`,
            );
            return;
          }
          const knownId = movie.tmdbMovieId ?? canonicalId;
          let match;
          if (knownId !== null) {
            const details = await dependencies.fetchDetails(knownId);
            if (details.id !== knownId) {
              throw new Error(
                `TMDB cover response identity mismatch for ${knownId}`,
              );
            }
            match = {
              tmdbMovieId: knownId,
              title: details.title,
              originalTitle: details.original_title,
              posterPath: details.poster_path,
              releaseDate: details.release_date,
              popularity: details.popularity,
              confidence: 1,
              sourceQuery: `tmdb:${knownId}`,
            };
          } else {
            const evaluation = await dependencies.evaluate(movie.name);
            if (!evaluation.bestCandidate) {
              result.skippedNoTmdbMatch += 1;
              return;
            }
            if (evaluation.bestCandidate.confidence < evaluation.threshold) {
              result.skippedLowConfidence += 1;
              return;
            }
            if (!evaluation.acceptedCandidate) {
              // Preserve the result shape, but do not misclassify ambiguity as
              // permission to use the best candidate's poster.
              if (evaluation.decisionReason === "missing-poster")
                result.skippedNoPoster += 1;
              else result.skippedNoTmdbMatch += 1;
              return;
            }
            match = evaluation.acceptedCandidate;
          }
          if (!match.posterPath) {
            result.skippedNoPoster += 1;
            return;
          }
          let uploadedCover;
          try {
            uploadedCover = await dependencies.uploadPoster(
              s3Client,
              movie.name,
              match,
              normalizedPrefix,
              uploadedPosterCache,
            );
          } catch (error) {
            result.failedUploads += 1;
            console.warn(
              `[TMDB Cover Sync] Poster upload failed for movie ${movie.id}`,
              error,
            );
            return;
          }
          // Cover-only compare-and-set: concurrent catalog identity changes must
          // not receive a poster prepared for the old identity. Never modify
          // canonical keys, TMDB relations, metadata or showing ownership here.
          const updated = await dependencies.movie.updateMany({
            where: {
              id: movie.id,
              tmdbMovieId: movie.tmdbMovieId,
              canonicalKey: movie.canonicalKey,
              ...(!options?.forceRefreshExistingCovers
                ? { coverUrl: movie.coverUrl }
                : {}),
            },
            data: {
              coverUrl: uploadedCover.publicUrl,
              coverStorageKey: uploadedCover.objectKey,
              coverConfidence: match.confidence,
            },
          });
          result.updatedMovies += updated.count;
        }),
      ),
    );
    if (page.length < pageSize) return result;
    after = page.at(-1)!.id;
  }
};

const sharedMatcher = new TmdbMovieMatcher();

export const evaluateMovieTitleAgainstTmdb = async (title: string) => {
  return sharedMatcher.evaluate(title);
};
