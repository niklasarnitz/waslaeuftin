import { randomUUID } from "node:crypto";

import type { Prisma, ProviderUpdateRun } from "@waslaeuftin/db";
import type { ProviderFetcher } from "@waslaeuftin/helpers/catalogUpdater/providerFetchers";
import type { ResolvePhase } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";
import { db } from "@waslaeuftin/db/client";
import { withTimeLimit } from "@waslaeuftin/helpers/catalogUpdater/fetchHelpers";
import { providerFetchers } from "@waslaeuftin/helpers/catalogUpdater/providerFetchers";
import { resolveAndPersistCatalog } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";
import { sendPushoverNotification } from "@waslaeuftin/helpers/notifications/sendPushoverNotification";
import { RateLimitedQueue } from "@waslaeuftin/helpers/RateLimitedQueue";

export type ProviderUpdateTrigger = "cron" | "manual" | "cli";

// batchId is the owner's unguessable token; updatedAt on active rows is its
// lease. Heartbeats include queued providers, even during a long fetch.
const STALE_RUN_MS = 30 * 60 * 1000;
const HEARTBEAT_MS = 60 * 1000;
// Heartbeats must not keep a stuck fetch/enrichment alive indefinitely. Each
// provider has this long for itself, counted from its own start.
const MAX_PROVIDER_RUNTIME_MS = 2 * 60 * 60 * 1000;
// Starting all providers at once starved requests and database transactions.
const MAX_PARALLEL_PROVIDERS = 8;
const MAX_PROGRESS_WRITE_MS = 30 * 1000;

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

const updateActiveRun = async (
  id: number,
  data: Prisma.ProviderUpdateRunUpdateManyMutationInput,
) => {
  try {
    await withTimeLimit(
      db.providerUpdateRun.updateMany({
        where: { id, status: { in: [...ACTIVE_STATUSES] } },
        data,
      }),
      MAX_PROGRESS_WRITE_MS,
      new Error("Progress write timed out"),
    );
  } catch (error) {
    // Progress bookkeeping must never fail or stall the actual update.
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

// One fresh row keeps the whole batch alive. Skip rows locked by a provider that
// is saving, so the heartbeat never waits for them while holding the lock.
const renewBatchLease = (batchId: string, isActive: () => boolean) =>
  withReservationLock((tx) =>
    // Check inside the lock too: acquiring it may outlive the batch.
    isActive()
      ? tx.$executeRaw`
          UPDATE "ProviderUpdateRun"
          SET "updatedAt" = ${new Date().toISOString()}::timestamp(3)
          WHERE id IN (
            SELECT id FROM "ProviderUpdateRun"
            WHERE "batchId" = ${batchId} AND status IN ('QUEUED', 'RUNNING')
            FOR UPDATE SKIP LOCKED
          )`
      : Promise.resolve(0),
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
  isActive: () => boolean,
) => {
  const updateRun = (data: Prisma.ProviderUpdateRunUpdateManyMutationInput) =>
    isActive() ? updateActiveRun(run.id, data) : Promise.resolve();
  console.info(`[ProviderUpdate] ${fetcher.name}: starting (run ${run.id})`);

  await updateRun({
    status: "RUNNING",
    phase: "FETCHING",
    startedAt: new Date(),
  });

  let cinemasProcessed = 0;
  let cinemasFailed = 0;
  let identityHolds: Prisma.InputJsonArray = [];

  try {
    if (!isActive()) return false;
    const catalog = await fetcher.fetch(
      {
        onCinemasSelected: (total) =>
          updateRun({
            cinemasTotal: total,
            phaseTotal: total,
            phaseDone: 0,
          }),
        onChunkProcessed: (processed, failed) => {
          cinemasProcessed += processed;
          cinemasFailed += failed;
          return updateRun({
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
    if (!isActive()) return false;
    // This row's own lock is enough here: recovery rechecks the status it
    // changes, and assertOwner fences every later write.
    const { count } = await db.providerUpdateRun.updateMany({
      where: {
        id: run.id,
        batchId: run.batchId,
        status: { in: [...ACTIVE_STATUSES] },
      },
      data: { updatedAt: new Date() },
    });
    if (count === 0) {
      throw new Error("Batch lease expired before persistence.");
    }
    if (!isActive()) return false;
    catalog.provider = fetcher.name;

    console.info(
      `[ProviderUpdate] ${fetcher.name}: fetched ${catalog.movies.length} movies, ${catalog.showings.length} showings`,
    );

    await updateRun({
      moviesFetched: catalog.movies.length,
      showingsFetched: catalog.showings.length,
    });
    if (!isActive()) return false;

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
          assertActive: () => {
            if (!isActive()) throw new Error("Provider runtime limit exceeded");
          },
          assertOwner: async (tx) => {
            if (!isActive()) throw new Error("Provider runtime limit exceeded");
            // Recovery must wait for the programme transaction to commit.
            const rows = await tx.$queryRaw<{ id: number }[]>`
              SELECT id FROM "ProviderUpdateRun"
              WHERE id = ${run.id} AND "batchId" = ${run.batchId} AND status = 'RUNNING'
              FOR UPDATE`;
            if (!rows.length || !isActive())
              throw new Error("Lost provider run ownership");
          },
          onPhase: (phase, total) =>
            updateRun({
              phase: RESOLVE_PHASES[phase],
              phaseTotal: total,
              phaseDone: 0,
            }),
          onProgress: (done) => updateRun({ phaseDone: done }),
        },
      );
      if (!isActive()) return false;

      await updateRun({
        showingsCreated: result.totalShowings,
        canonicalMovies: result.canonicalMovies,
        tmdbMatched: result.tmdbMatched,
        tmdbUnmatched: result.tmdbUnmatched,
      });
      if (result.heldShowings) identityHolds = result.identityHolds;
    }

    cinemasFailed = Math.max(
      cinemasFailed,
      catalog.failedCinemaIds?.length ?? 0,
    );
    const heldShowings = identityHolds.length;
    if (cinemasFailed || heldShowings) {
      if (!catalog.fetchedCinemaIds?.length && !heldShowings)
        throw new Error("No cinema fetched");
      const summary = [
        ...(cinemasFailed ? [`${cinemasFailed} failed cinemas`] : []),
        ...(heldShowings
          ? [`${heldShowings} screenings held for identity review`]
          : []),
      ].join("; ");
      await updateRun({
        status: "PARTIAL",
        phase: "DONE",
        cinemasFailed,
        identityHolds,
        error: summary,
        finishedAt: new Date(),
      });
      console.warn(`[ProviderUpdate] ${fetcher.name}: ${summary}`);
      return "partial" as const;
    }
    await updateRun({
      status: "SUCCEEDED",
      phase: "DONE",
      finishedAt: new Date(),
    });
    console.info(`[ProviderUpdate] ${fetcher.name}: done`);
    return true;
  } catch (error) {
    if (!isActive()) return false;
    // Report only counters we own, never provider or database error messages.
    const errorOutput = [
      errorToString(error),
      ...(cinemasFailed ? [`${cinemasFailed} failed cinemas`] : []),
    ].join("; ");
    console.error(
      `[ProviderUpdate] ${fetcher.name}, run ${run.id}: ${errorOutput}`,
    );

    await updateRun({
      status: "FAILED",
      cinemasFailed,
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

const executeRunWithinLimit = async (
  run: ProviderUpdateRun,
  fetcher: ProviderFetcher,
  retryUnmatched: boolean,
) => {
  const deadline = Date.now() + MAX_PROVIDER_RUNTIME_MS;
  let closed = false;
  // The clock check also fences a suspended owner before its timer can fire.
  const isActive = () => !closed && Date.now() < deadline;
  let expire = () => {};
  const expired = new Promise<false>((resolve) => {
    expire = () => {
      closed = true;
      resolve(false);
    };
  });
  const deadlineTimer = setTimeout(expire, MAX_PROVIDER_RUNTIME_MS);
  deadlineTimer.unref();

  try {
    const result = await Promise.race([
      executeRun(run, fetcher, retryUnmatched, isActive),
      expired,
    ]);
    if (!result && !isActive())
      await updateActiveRun(run.id, {
        status: "FAILED",
        error: "Provider runtime limit exceeded (2 hours).",
        finishedAt: new Date(),
      });
    return result;
  } finally {
    closed = true;
    clearTimeout(deadlineTimer);
  }
};

const executeBatch = async (
  batchId: string,
  runs: ProviderUpdateRun[],
  fetchers: ProviderFetcher[],
  retryUnmatched = false,
) => {
  let closed = false;
  let heartbeatPending: Promise<unknown> | undefined;
  const heartbeat = () => {
    if (closed || heartbeatPending) return;
    heartbeatPending = renewBatchLease(batchId, () => !closed)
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

    const slots = new RateLimitedQueue(MAX_PARALLEL_PROVIDERS, 0);
    const results = await Promise.allSettled(
      runs.map((run) =>
        slots.run(() =>
          executeRunWithinLimit(
            run,
            fetchers.find(({ name }) => name === run.provider)!,
            retryUnmatched,
          ),
        ),
      ),
    );
    const failedProviders = runs
      .filter((_, index) => {
        const result = results[index]!;
        return result.status === "rejected" || !result.value;
      })
      .map((run) => run.provider);

    const partialProviders = runs
      .filter((_, index) => {
        const result = results[index]!;
        return result.status === "fulfilled" && result.value === "partial";
      })
      .map((run) => run.provider);
    console.info(
      `[ProviderUpdate] Batch ${batchId} finished: ${failedProviders.length} failed, ${partialProviders.length} partial`,
    );
    return { batchId, failedProviders, partialProviders };
  } finally {
    closed = true;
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
