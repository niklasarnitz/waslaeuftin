import type { ProviderUpdateRun } from "@waslaeuftin/db";

export const IDENTITY_HOLD_LIMIT = 20;

type IdentityHold = {
  cinemaId: number;
  dateTime: string;
  movieId: number;
  previousMovieId: number | null;
  reason: string;
};

export type AdminRun = Omit<ProviderUpdateRun, "identityHolds"> & {
  identityHolds: IdentityHold[];
  identityHoldCount: number;
};

// Validate the projected JSON before rendering it. Never spread diagnostic
// objects: future provider fields may include private source material.
export function readIdentityHolds(value: unknown): IdentityHold[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, IDENTITY_HOLD_LIMIT).flatMap((entry: unknown) => {
    if (!entry || typeof entry !== "object") return [];
    const hold = entry as Record<string, unknown>;
    const validId = (id: unknown): id is number =>
      typeof id === "number" && Number.isSafeInteger(id) && id > 0;
    if (
      !validId(hold.cinemaId) ||
      !validId(hold.movieId) ||
      !(hold.previousMovieId === null || validId(hold.previousMovieId)) ||
      typeof hold.dateTime !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(
        hold.dateTime,
      ) ||
      !Number.isFinite(Date.parse(hold.dateTime)) ||
      typeof hold.reason !== "string"
    )
      return [];
    return [
      {
        cinemaId: hold.cinemaId,
        dateTime: hold.dateTime,
        movieId: hold.movieId,
        previousMovieId: hold.previousMovieId,
        reason: hold.reason.slice(0, 200),
      },
    ];
  });
}

// Bound the diagnostic payload in PostgreSQL, not after transferring the full
// JSON array to the application. Used for both history and the batch summary.
export async function adminRunProjection() {
  const { Prisma } = await import("@waslaeuftin/db");
  return Prisma.sql`
    run.id, run."batchId", run.provider, run.trigger, run.status, run.phase,
    run."phaseTotal", run."phaseDone", run."cinemasTotal", run."cinemasProcessed",
    run."cinemasFailed", run."moviesFetched", run."showingsFetched",
    run."showingsCreated", run."canonicalMovies", run."tmdbMatched",
    run."tmdbUnmatched", run.error, run."queuedAt", run."startedAt",
    run."finishedAt", run."updatedAt",
    CASE WHEN jsonb_typeof(run."identityHolds") = 'array'
      THEN jsonb_array_length(run."identityHolds") ELSE 0 END AS "identityHoldCount",
    (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'cinemaId', hold.value->'cinemaId',
      'dateTime', left(hold.value->>'dateTime', 30),
      'movieId', hold.value->'movieId',
      'previousMovieId', hold.value->'previousMovieId',
      'reason', left(hold.value->>'reason', 200)
    ) ORDER BY hold.position), '[]'::jsonb)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(run."identityHolds") = 'array'
      THEN run."identityHolds" ELSE '[]'::jsonb END)
      WITH ORDINALITY AS hold(value, position)
    WHERE hold.position <= ${IDENTITY_HOLD_LIMIT}) AS "identityHolds"
  `;
}
