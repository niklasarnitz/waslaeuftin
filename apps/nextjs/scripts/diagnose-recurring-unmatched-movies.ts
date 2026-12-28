import { TmdbMatchEvaluationSchema } from "@waslaeuftin/types/TmdbMatchEvaluation";

export const diagnosticUsage = `Usage (from apps/nextjs):
  bun run with-env -- bun scripts/diagnose-recurring-unmatched-movies.ts [--limit N]

Read-only JSON diagnostic; defaults to the top 50 title buckets (maximum 1000).
Recurring means at least two listed Showing rows strictly after the captured
asOf time, across Movie IDs with tmdbMovieId IS NULL. Counts span all cinemas.
Bucket: lower(trim(Movie.name)); this is a reporting bucket, NOT an identity match.
Rank: future showing count descending, cinema count descending, title ascending.
Reasons count stored per-showing decisions, not candidates or fresh TMDB checks.
Legacy/missing/unknown decisions and stored matches on unmatched movies are
reported separately. No raw source evidence, URLs or candidate details are read
into the report. No network matching, record merging, or database writes occur.
Contributing movie IDs and titles remain visible; no records are merged.
No fuzzy matching, punctuation/inner-whitespace normalization or historical counts.
Use --help without database access. Requires DATABASE_URL otherwise.`;

export function parseDiagnosticArgs(args: string[]): number | "help" {
  if (args.length === 1 && args[0] === "--help") return "help";
  if (args.length === 0) return 50;
  if (
    args.length !== 2 ||
    args[0] !== "--limit" ||
    !/^[1-9]\d*$/.test(args[1] ?? "")
  )
    throw new Error(diagnosticUsage);
  const limit = Number(args[1]);
  if (!Number.isSafeInteger(limit) || limit > 1000)
    throw new Error(diagnosticUsage);
  return limit;
}

export interface RecurringUnmatchedMovie {
  titleBucket: string;
  movieIds: number[];
  titles: string[];
  futureShowingCount: number;
  cinemaCount: number;
  firstShowing: Date;
  lastShowing: Date;
  rejectionReasons: { reason: string; showingCount: number }[];
}

// SQL aggregates and ranks before applying the limit. Only a fixed vocabulary
// leaves the database; matchEvaluation can contain private source queries and
// candidate metadata, so never return the JSON wholesale or echo unknown text.
export async function recurringUnmatchedMoviesQuery(asOf: Date, limit: number) {
  // The DB package re-exports its client eagerly. Defer it even for SQL building
  // so help and argument validation do not need DATABASE_URL.
  const { Prisma } = await import("@waslaeuftin/db");
  const reasons = TmdbMatchEvaluationSchema.shape.decisionReason
    .unwrap()
    .options.filter((reason) => reason !== "matched");
  return Prisma.sql`
    WITH ranked AS (
      SELECT lower(btrim(m.name)) AS "titleBucket",
        array_agg(DISTINCT m.id ORDER BY m.id) AS "movieIds",
        array_agg(DISTINCT m.name ORDER BY m.name) AS titles,
        COUNT(*)::int AS "futureShowingCount",
        COUNT(DISTINCT s."cinemaId")::int AS "cinemaCount",
        MIN(s."dateTime") AS "firstShowing",
        MAX(s."dateTime") AS "lastShowing"
      FROM "Movie" m
      JOIN "Showing" s ON s."movieId" = m.id
      WHERE m."tmdbMovieId" IS NULL
        AND s."isListed" = true AND s."dateTime" > ${asOf}
      GROUP BY lower(btrim(m.name))
      HAVING COUNT(*) >= 2
      ORDER BY "futureShowingCount" DESC, "cinemaCount" DESC, "titleBucket"
      LIMIT ${limit}
    )
    SELECT ranked.*, reasons."rejectionReasons"
    FROM ranked
    CROSS JOIN LATERAL (
      SELECT jsonb_agg(
        jsonb_build_object('reason', reason, 'showingCount', count)
        ORDER BY count DESC, reason
      ) AS "rejectionReasons"
      FROM (
        SELECT CASE
          WHEN s."matchEvaluation" IS NULL OR s."matchEvaluation" = 'null'::jsonb
            THEN 'not-recorded'
          WHEN jsonb_typeof(s."matchEvaluation") <> 'object'
            THEN 'unrecognized-evaluation'
          WHEN s."matchEvaluation"->>'decisionReason' IN (${Prisma.join(reasons)})
            THEN s."matchEvaluation"->>'decisionReason'
          WHEN s."matchEvaluation"->>'decisionReason' = 'matched'
            THEN 'stored-match-on-unmatched-movie'
          WHEN s."matchEvaluation"->>'decisionReason' IS NULL
            THEN 'reason-not-recorded'
          ELSE 'unrecognized-evaluation'
        END AS reason, COUNT(*)::int AS count
        FROM "Showing" s
        WHERE s."movieId" = ANY(ranked."movieIds")
          AND s."isListed" = true AND s."dateTime" > ${asOf}
        GROUP BY reason
      ) grouped
    ) reasons
    ORDER BY ranked."futureShowingCount" DESC, ranked."cinemaCount" DESC,
      ranked."titleBucket"
  `;
}

if (import.meta.main) {
  try {
    const limit = parseDiagnosticArgs(process.argv.slice(2));
    if (limit === "help") {
      console.log(diagnosticUsage);
    } else {
      // Lazy import keeps help, argument validation and tests DB-independent.
      const { db } = await import("@waslaeuftin/db/client");
      try {
        const asOf = new Date();
        const movies = await db.$transaction(async (tx) => {
          await tx.$executeRaw`SET TRANSACTION READ ONLY`;
          return tx.$queryRaw<RecurringUnmatchedMovie[]>(
            await recurringUnmatchedMoviesQuery(asOf, limit),
          );
        });
        console.log(
          JSON.stringify(
            {
              mode: "read-only",
              asOf,
              limit,
              recurrenceMinimum: 2,
              grouping:
                "lower(trim(Movie.name)); reporting buckets, not identity matches",
              returnedBucketCount: movies.length,
              buckets: movies,
            },
            null,
            2,
          ),
        );
      } finally {
        await db.$disconnect();
      }
    }
  } catch {
    // Do not echo connection strings, SQL errors or provider data to stdout.
    console.error(
      `Diagnostic failed. Check arguments and database access.\n${diagnosticUsage}`,
    );
    process.exitCode = 1;
  }
}
