import { TmdbMatchEvaluationSchema } from "@waslaeuftin/types/TmdbMatchEvaluation";

// Only aggregate allowlisted decisions in SQL. Never project private evaluation
// JSON, source evidence, candidate titles, booking URLs or unknown reason text.
export async function adminMatchingQuery(asOf: Date, providers: string[]) {
  const { Prisma } = await import("@waslaeuftin/db");
  const reasons = TmdbMatchEvaluationSchema.shape.decisionReason
    .unwrap()
    .options.filter((reason) => reason !== "matched");
  const recent = new Date(asOf.getTime() - 7 * 86_400_000);
  const previous = new Date(asOf.getTime() - 14 * 86_400_000);
  const until = new Date(asOf.getTime() + 28 * 86_400_000);
  return Prisma.sql`
    WITH outcomes AS MATERIALIZED (
      SELECT CASE WHEN s."sourceProvider" = ANY(${providers}::text[])
          THEN s."sourceProvider" ELSE 'Unknown / legacy' END AS provider,
        m.id AS "movieId", m.name AS title, m."tmdbMovieId" IS NULL AS unmatched,
        CASE
          WHEN s."matchEvaluation" IS NULL OR s."matchEvaluation" = 'null'::jsonb
            THEN 'not-recorded'
          WHEN jsonb_typeof(s."matchEvaluation") <> 'object'
            THEN 'unrecognized-evaluation'
          WHEN s."matchEvaluation"->>'decisionReason' IN (${Prisma.join(reasons)}, 'matched')
            THEN s."matchEvaluation"->>'decisionReason'
          WHEN s."matchEvaluation"->>'decisionReason' IS NULL
            THEN 'reason-not-recorded'
          ELSE 'unrecognized-evaluation'
        END AS reason,
        CASE WHEN s."matchEvaluatedAt" >= ${recent} AND s."matchEvaluatedAt" <= ${asOf}
          THEN 'recent'
          WHEN s."matchEvaluatedAt" >= ${previous} AND s."matchEvaluatedAt" < ${recent}
          THEN 'previous' ELSE 'undated-or-outside' END AS cohort
      FROM "Showing" s JOIN "Movie" m ON m.id = s."movieId"
      WHERE s."isListed" = true AND s."dateTime" > ${asOf} AND s."dateTime" <= ${until}
    ), counts AS (
      SELECT provider, COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE unmatched)::int AS unmatched,
        COUNT(*) FILTER (WHERE cohort = 'undated-or-outside')::int AS "outsideCohorts",
        COUNT(*) FILTER (WHERE cohort = 'recent' AND reason = 'matched')::int AS "recentMatched",
        COUNT(*) FILTER (WHERE cohort = 'recent' AND reason IN (${Prisma.join(reasons)}))::int AS "recentRejected",
        COUNT(*) FILTER (WHERE cohort = 'recent' AND reason NOT IN (${Prisma.join(reasons)}, 'matched'))::int AS "recentUnknown",
        COUNT(*) FILTER (WHERE cohort = 'previous' AND reason = 'matched')::int AS "previousMatched",
        COUNT(*) FILTER (WHERE cohort = 'previous' AND reason IN (${Prisma.join(reasons)}))::int AS "previousRejected",
        COUNT(*) FILTER (WHERE cohort = 'previous' AND reason NOT IN (${Prisma.join(reasons)}, 'matched'))::int AS "previousUnknown"
      FROM outcomes GROUP BY provider
    ), title_reasons AS (
      SELECT provider, "movieId", title,
        CASE WHEN reason = 'matched' THEN 'stored-match-on-unmatched-movie' ELSE reason END AS reason,
        COUNT(*)::int AS count
      FROM outcomes WHERE unmatched GROUP BY provider, "movieId", title, reason
    ), titles AS (
      SELECT provider, "movieId", title, SUM(count)::int AS count,
        jsonb_agg(jsonb_build_object('reason', reason, 'count', count)
          ORDER BY count DESC, reason) AS reasons,
        row_number() OVER (PARTITION BY provider ORDER BY SUM(count) DESC, title, "movieId") AS rank
      FROM title_reasons GROUP BY provider, "movieId", title
    ), provider_names AS (
      SELECT unnest(${providers}::text[]) AS provider
      UNION SELECT provider FROM counts
    )
    SELECT p.provider, COALESCE(c.total, 0) AS total,
      COALESCE(c.unmatched, 0) AS unmatched,
      COALESCE(c."outsideCohorts", 0) AS "outsideCohorts",
      COALESCE(c."recentMatched", 0) AS "recentMatched",
      COALESCE(c."recentRejected", 0) AS "recentRejected",
      COALESCE(c."recentUnknown", 0) AS "recentUnknown",
      COALESCE(c."previousMatched", 0) AS "previousMatched",
      COALESCE(c."previousRejected", 0) AS "previousRejected",
      COALESCE(c."previousUnknown", 0) AS "previousUnknown",
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'movieId', t."movieId", 'title', t.title, 'count', t.count, 'reasons', t.reasons
      ) ORDER BY t.rank) FROM titles t WHERE t.provider = p.provider AND t.rank <= 10), '[]'::jsonb) AS titles
    FROM provider_names p LEFT JOIN counts c USING (provider)
    ORDER BY unmatched DESC, p.provider
  `;
}
