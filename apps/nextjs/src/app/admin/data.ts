import { unstable_cache } from "next/cache";

import type { MatchingDashboardProps } from "@waslaeuftin/app/admin/_components/MatchingDashboard";
import type { AdminRun } from "@waslaeuftin/app/admin/_components/runData";
import { adminMatchingQuery } from "@waslaeuftin/app/admin/_components/matchingData";
import {
  adminRunProjection,
  readIdentityHolds,
} from "@waslaeuftin/app/admin/_components/runData";
import { db } from "@waslaeuftin/db/client";
import { providerFetchers } from "@waslaeuftin/helpers/catalogUpdater/providerFetchers";

let matchingPending: Promise<MatchingDashboardProps> | undefined;

// Authentication is enforced by the page before mounting the dashboard. Share
// concurrent misses, and constrain this aggregate to a read-only transaction.
export const getAdminMatching = unstable_cache(
  () => {
    matchingPending ??= (async () => {
      const asOf = new Date();
      const query = await adminMatchingQuery(
        asOf,
        providerFetchers.map(({ name }) => name),
      );
      const providers = await db.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET TRANSACTION READ ONLY`;
          await tx.$executeRaw`SET LOCAL statement_timeout = '15s'`;
          return tx.$queryRaw<MatchingDashboardProps["providers"]>(query);
        },
        { timeout: 20_000 },
      );
      return { asOf: asOf.toISOString(), providers };
    })().finally(() => {
      matchingPending = undefined;
    });
    return matchingPending;
  },
  ["admin-matching-v1"],
  { revalidate: 900 },
);

let showingCountPending:
  Promise<{ count: number; countedAt: string }> | undefined;

// Keep the expensive exact scan separate from the frequently refreshed inventory.
// Share an in-flight scan across concurrent cache misses/revalidations per process.
export const getAdminShowingCount = unstable_cache(
  () => {
    showingCountPending ??= (async () => {
      const countedAt = new Date().toISOString();
      const count = await db.showing.count();
      return { count, countedAt };
    })().finally(() => {
      showingCountPending = undefined;
    });
    return showingCountPending;
  },
  ["admin-showing-count-v1"],
  { revalidate: 900 },
);

// Inventory changes much less often than run progress. Authentication stays
// outside this cache, in the page/action that calls it.
export const getAdminInventory = unstable_cache(
  async () => {
    const [movieCount, cinemaCount, cityCount, cinemaCountries, providers] =
      await Promise.all([
        db.movie.count(),
        db.cinema.count(),
        db.city.count(),
        db.cinema.groupBy({ by: ["country"], orderBy: { country: "asc" } }),
        Promise.all(
          providerFetchers.map(async ({ name, cinemaWhere }) => ({
            provider: name,
            cinemasByCountry: await db.cinema.groupBy({
              by: ["country"],
              where: cinemaWhere,
              _count: { _all: true },
            }),
          })),
        ),
      ]);
    return {
      movieCount,
      cinemaCount,
      cityCount,
      cinemaCountries,
      providers,
    };
  },
  ["admin-inventory-v2"],
  { revalidate: 60 },
);

export const getAdminRuns = async () => {
  // Seek into (provider, queuedAt) rather than ranking the entire history.
  const providers = providerFetchers.map(({ name }) => name);
  const projection = await adminRunProjection();
  const rows = await db.$queryRaw<AdminRun[]>`
    SELECT ${projection} FROM unnest(${providers}::text[]) AS configured(name)
    CROSS JOIN LATERAL (
      SELECT * FROM "ProviderUpdateRun" WHERE provider = configured.name
      ORDER BY "queuedAt" DESC, id DESC LIMIT 10
    ) run
    ORDER BY run."queuedAt" DESC, run.id DESC
  `;
  const normalize = (run: AdminRun): AdminRun => ({
    ...run,
    identityHolds: readIdentityHolds(run.identityHolds),
  });
  const runs = rows.map(normalize);
  const latestRun = runs[0];
  const latestBatch = latestRun
    ? (
        await db.$queryRaw<AdminRun[]>`
        SELECT ${projection} FROM "ProviderUpdateRun" run
        WHERE run."batchId" = ${latestRun.batchId}
        ORDER BY run.id ASC
      `
      ).map(normalize)
    : [];
  return { runs, latestRun, latestBatch };
};
