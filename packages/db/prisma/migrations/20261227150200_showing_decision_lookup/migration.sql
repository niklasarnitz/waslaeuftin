-- Prisma cannot represent this partial expression index. Keep the predicate
-- and the legacy provider default aligned with resolveAndPersistCatalog.
CREATE INDEX CONCURRENTLY "Showing_decision_lookup_idx" ON "Showing" (
  "cinemaId", "rawMovieName", (coalesce("sourceProvider", 'unknown')), "providerFilmId"
) WHERE "matchEvaluatedAt" IS NOT NULL AND "matchEvaluation" IS NOT NULL;
