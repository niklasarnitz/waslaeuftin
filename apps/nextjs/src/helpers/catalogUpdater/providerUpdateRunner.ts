import { randomUUID } from "node:crypto";

import type { Prisma, ProviderUpdateRun } from "@waslaeuftin/db";
import type { ProviderFetcher } from "@waslaeuftin/helpers/catalogUpdater/providerFetchers";
import type { ResolvePhase } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";
import { db } from "@waslaeuftin/db/client";
import { providerFetchers } from "@waslaeuftin/helpers/catalogUpdater/providerFetchers";
import { resolveAndPersistCatalog } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";
import { sendPushoverNotification } from "@waslaeuftin/helpers/notifications/sendPushoverNotification";

export type ProviderUpdateTrigger = "cron" | "manual" | "cli";

// batchId is the owner's unguessable token; updatedAt on active rows is its
// lease. Heartbeats include queued providers, even during a long fetch.
const STALE_RUN_MS = 30 * 60 * 1000;
const HEARTBEAT_MS = 60 * 1000;

const ACTIVE_STATUSES = ["QUEUED", "RUNNING"] as const;

const RESOLVE_PHASES = {
  matching: "MATCHING",
  tmdb: "TMDB",
  persisting: "PERSISTING",
} as const satisfies Record<ResolvePhase, string>;

// Messages/stacks may contain request URLs, credentials, bodies or SQL. Do not
// persist or forward them, including arbitrary caller-controlled error names.
export const errorToString = (error: unknown) => {
  if (error instanceof TypeError) return "TypeError";
  if (error instanceof RangeError) return "RangeError";
  if (error instanceof SyntaxError) return "SyntaxError";
  if (error instanceof Error) return "Error";
  return "UnknownError";
};

const withReservationLock = <T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
) =>
  db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
      // Shared by CLI, cron, admin, and heartbeat/lease recovery. The lock is
      // transaction-scoped, so pooled connections cannot leak ownership.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1464617294, 1)`;
      return operation(tx);
    },
    { maxWait: 5_000, timeout: 10_000 },
  );

const updateRun = async (
  id: number,
  data: Prisma.ProviderUpdateRunUpdateManyMutationInput,
) => {
  try {
    await db.providerUpdateRun.updateMany({
      where: { id, status: { in: [...ACTIVE_STATUSES] } },
      data,
    });
  } catch (error) {
    // Progress bookkeeping must never fail the actual update.
    console.warn(
      `[ProviderUpdate] Could not update run ${id}: ${errorToString(error)}`,
    );
  }
};

const failStaleBatches = async (tx: Prisma.TransactionClient) => {
  const staleBefore = new Date(Date.now() - STALE_RUN_MS);
  const batches = await tx.providerUpdateRun.groupBy({
    by: ["batchId"],
    where: { status: { in: [...ACTIVE_STATUSES] } },
    _max: { updatedAt: true },
  });
  const staleBatchIds = batches
    .filter(
      (batch) => batch._max.updatedAt && batch._max.updatedAt < staleBefore,
    )
    .map((batch) => batch.batchId);
  if (staleBatchIds.length === 0) return 0;
  const { count } = await tx.providerUpdateRun.updateMany({
    where: {
      status: { in: [...ACTIVE_STATUSES] },
      batchId: { in: staleBatchIds },
    },
    data: {
      status: "FAILED",
      error: "Abandoned: no batch heartbeat for 30 minutes.",
      finishedAt: new Date(),
    },
  });

  return count;
};

// Safe on any instance; startup is deliberately not evidence of abandonment.
export const failInterruptedRuns = () => withReservationLock(failStaleBatches);

const renewBatchLease = (batchId: string) =>
  withReservationLock((tx) =>
    tx.providerUpdateRun.updateMany({
      where: { batchId, status: { in: [...ACTIVE_STATUSES] } },
      data: { updatedAt: new Date() },
    }),
  );

const selectProviders = (providers?: string[]) => {
  if (!providers || providers.length === 0) return providerFetchers;

  const requested = new Set(providers.map((name) => name.toLowerCase()));
  const selected = providerFetchers.filter((provider) =>
    requested.has(provider.name.toLowerCase()),
  );

  if (selected.length !== requested.size) {
    const known = new Set(providerFetchers.map((p) => p.name.toLowerCase()));
    const unknown = providers.filter((name) => !known.has(name.toLowerCase()));
    throw new Error(
      `Unknown provider(s): ${unknown.join(", ")}. Available providers: ${providerFetchers.map((p) => p.name).join(", ")}`,
    );
  }

  return selected;
};

const executeRun = async (
  run: ProviderUpdateRun,
  fetcher: ProviderFetcher,
  retryUnmatched: boolean,
) => {
  console.info(`[ProviderUpdate] ${fetcher.name}: starting (run ${run.id})`);

  await updateRun(run.id, {
    status: "RUNNING",
    phase: "FETCHING",
    startedAt: new Date(),
  });

  let cinemasProcessed = 0;
  let cinemasFailed = 0;

  try {
    const catalog = await fetcher.fetch(
      {
        onCinemasSelected: (total) =>
          updateRun(run.id, {
            cinemasTotal: total,
            phaseTotal: total,
            phaseDone: 0,
          }),
        onChunkProcessed: (processed, failed) => {
          cinemasProcessed += processed;
          cinemasFailed += failed;
          return updateRun(run.id, {
            cinemasProcessed,
            cinemasFailed,
            phaseDone: cinemasProcessed,
          });
        },
      },
      { force: run.trigger === "manual" || retryUnmatched },
    );
    // A suspended owner may resume after another instance recovered its lease.
    // Do not persist its fetched result or resurrect the recovered rows.
    if ((await renewBatchLease(run.batchId)).count === 0) {
      throw new Error("Batch lease expired before persistence.");
    }
    catalog.provider = fetcher.name;

    console.info(
      `[ProviderUpdate] ${fetcher.name}: fetched ${catalog.movies.length} movies, ${catalog.showings.length} showings`,
    );

    await updateRun(run.id, {
      moviesFetched: catalog.movies.length,
      showingsFetched: catalog.showings.length,
    });

    // Persistence owns freshness and confirmed-empty programme reconciliation.
    // A failed/held venue must never be stamped fresh by this outer runner.
    if (
      catalog.movies.length > 0 ||
      catalog.showings.length > 0 ||
      (catalog.fetchedCinemaIds?.length ?? 0) > 0
    ) {
      const result = await (fetcher.persist ?? resolveAndPersistCatalog)(
        [catalog],
        {
          retryUnmatched,
          assertOwner: async (tx) => {
            // Recovery must wait for the programme transaction to commit.
            const rows = await tx.$queryRaw<{ id: number }[]>`
              SELECT id FROM "ProviderUpdateRun"
              WHERE id = ${run.id} AND "batchId" = ${run.batchId} AND status = 'RUNNING'
              FOR UPDATE`;
            if (!rows.length) throw new Error("Lost provider run ownership");
          },
          onPhase: (phase, total) =>
            updateRun(run.id, {
              phase: RESOLVE_PHASES[phase],
              phaseTotal: total,
              phaseDone: 0,
            }),
          onProgress: (done) => updateRun(run.id, { phaseDone: done }),
        },
      );

      await updateRun(run.id, {
        showingsCreated: result.totalShowings,
        canonicalMovies: result.canonicalMovies,
        tmdbMatched: result.tmdbMatched,
        tmdbUnmatched: result.tmdbUnmatched,
      });
      if (result.heldShowings) throw new Error("Programme held for review");
    }

    cinemasFailed = Math.max(
      cinemasFailed,
      catalog.failedCinemaIds?.length ?? 0,
    );
    if (cinemasFailed > 0) {
      await updateRun(run.id, { cinemasFailed });
      throw new Error("Incomplete provider fetch");
    }
    await updateRun(run.id, {
      status: "SUCCEEDED",
      phase: "DONE",
      finishedAt: new Date(),
    });
    console.info(`[ProviderUpdate] ${fetcher.name}: done`);
    return true;
  } catch (error) {
    const errorOutput = errorToString(error);
    console.error(
      `[ProviderUpdate] ${fetcher.name}, run ${run.id}: ${errorOutput}`,
    );

    await updateRun(run.id, {
      status: "FAILED",
      error: errorOutput,
      finishedAt: new Date(),
    });
    await sendPushoverNotification(
      "Movie Update Failed",
      `Provider ${fetcher.name}, run ${run.id}: ${errorOutput}`,
    );
    return false;
  }
};

const reserveBatch = async (
  fetchers: ProviderFetcher[],
  trigger: ProviderUpdateTrigger,
) =>
  withReservationLock(async (tx) => {
    await failStaleBatches(tx);
    const activeRun = await tx.providerUpdateRun.findFirst({
      where: { status: { in: [...ACTIVE_STATUSES] } },
      orderBy: { queuedAt: "desc" },
    });
    if (activeRun) return null;
    const batchId = randomUUID();
    const runs = await tx.providerUpdateRun.createManyAndReturn({
      data: fetchers.map((fetcher) => ({
        batchId,
        provider: fetcher.name,
        trigger,
      })),
    });

    return { batchId, runs };
  });

const executeBatch = async (
  batchId: string,
  runs: ProviderUpdateRun[],
  fetchers: ProviderFetcher[],
  retryUnmatched = false,
) => {
  const failedProviders: string[] = [];
  let heartbeatPending: Promise<unknown> | undefined;
  const heartbeat = () => {
    if (heartbeatPending) return;
    heartbeatPending = renewBatchLease(batchId)
      .catch((error: unknown) => {
        console.warn(
          `[ProviderUpdate] Batch ${batchId} heartbeat: ${errorToString(error)}`,
        );
      })
      .finally(() => {
        heartbeatPending = undefined;
      });
  };
  const heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS);
  heartbeatTimer.unref();

  try {
    console.info(
      `[ProviderUpdate] Batch ${batchId}: updating ${fetchers.length} provider(s)`,
    );

    for (const fetcher of fetchers) {
      const run = runs.find((r) => r.provider === fetcher.name);
      if (!run) continue;

      const succeeded = await executeRun(run, fetcher, retryUnmatched);
      if (!succeeded) failedProviders.push(fetcher.name);
    }

    console.info(
      failedProviders.length > 0
        ? `[ProviderUpdate] Batch ${batchId} finished with failures: ${failedProviders.join(", ")}`
        : `[ProviderUpdate] Batch ${batchId} finished successfully`,
    );
  } finally {
    clearInterval(heartbeatTimer);
    await heartbeatPending;
    // Anything still queued (e.g. an unexpected throw) must not stay active.
    await db.providerUpdateRun
      .updateMany({
        where: { batchId, status: { in: [...ACTIVE_STATUSES] } },
        data: {
          status: "FAILED",
          error: "Batch aborted before this run finished.",
          finishedAt: new Date(),
        },
      })
      .catch((error: unknown) =>
        console.warn(
          `[ProviderUpdate] Could not close batch ${batchId}: ${errorToString(error)}`,
        ),
      );
  }

  return { batchId, failedProviders };
};

export type StartProviderUpdatesResult =
  { started: true; batchId: string } | { started: false; reason: string };

/**
 * Queues one run per provider and processes them in the background. Used by
 * the nightly cron and the admin page; returns once the runs are queued.
 */
export const startProviderUpdates = async ({
  providers,
  trigger,
}: {
  providers?: string[];
  trigger: Exclude<ProviderUpdateTrigger, "cli">;
}): Promise<StartProviderUpdatesResult> => {
  const fetchers = selectProviders(providers);
  const batch = await reserveBatch(fetchers, trigger);
  if (!batch)
    return { started: false, reason: "An update is already running." };

  const { batchId, runs } = batch;
  void executeBatch(batchId, runs, fetchers).catch(async (error: unknown) => {
    console.error(
      `[ProviderUpdate] Batch ${batchId} crashed: ${errorToString(error)}`,
    );
    await sendPushoverNotification(
      "Movie Update Crashed",
      `Update batch ${batchId} crashed:\n${errorToString(error)}`,
    );
  });

  return { started: true, batchId };
};

/**
 * Runs the given providers (all by default) to completion in this process.
 * Used by the CLI script.
 */
export const runProviderUpdates = async ({
  providers,
  retryUnmatched,
}: {
  providers?: string[];
  retryUnmatched?: boolean;
}) => {
  const fetchers = selectProviders(providers);
  const batch = await reserveBatch(fetchers, "cli");
  if (!batch) throw new Error("An update is already running.");
  const { batchId, runs } = batch;
  return executeBatch(batchId, runs, fetchers, retryUnmatched);
};
