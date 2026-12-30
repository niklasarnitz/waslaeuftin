import assert from "node:assert/strict";
import { mock, spyOn } from "bun:test";

import type { ProviderUpdateRun } from "@waslaeuftin/db";
import type { FetchProgressReporter } from "@waslaeuftin/helpers/catalogUpdater/fetchHelpers";
import type { ResolveProgressReporter } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";

// No network calls: the fetch replacement is installed before using even the
// real Pushover transport, and the provider registry below is entirely fake.
const logs: unknown[][] = [];
spyOn(console, "info").mockImplementation(() => undefined);
spyOn(console, "warn").mockImplementation((...args) => {
  logs.push(args);
});
spyOn(console, "error").mockImplementation((...args) => {
  logs.push(args);
});
process.env.PUSHOVER_TOKEN = "test-token";
process.env.PUSHOVER_USER = "test-user";
const timeoutSpy = spyOn(AbortSignal, "timeout");
const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
  Object.assign(
    async (_url: RequestInfo | URL, init?: RequestInit) => {
      assert.ok(init?.signal instanceof AbortSignal);
      assert.equal(init.signal.aborted, false);
      return new Response("secret response body", { status: 503 });
    },
    { preconnect: globalThis.fetch.preconnect },
  ),
);
const { sendPushoverNotification } =
  await import("@waslaeuftin/helpers/notifications/sendPushoverNotification");
await sendPushoverNotification("test", "test");
fetchMock.mockRejectedValue(new Error("secret network error"));
await sendPushoverNotification("test", "test");
assert.ok(!JSON.stringify(logs).includes("secret"));
assert.equal(fetchMock.mock.calls.length, 2);
assert.deepEqual(timeoutSpy.mock.calls, [[5_000], [5_000]]);
const notices: string[] = [];
mock.module(
  "@waslaeuftin/helpers/notifications/sendPushoverNotification",
  () => ({
    sendPushoverNotification: async (title: string, message: string) => {
      notices.push(`${title}: ${message}`);
    },
  }),
);

type Run = Pick<
  ProviderUpdateRun,
  "id" | "batchId" | "provider" | "trigger" | "status" | "updatedAt"
> & { error?: string; identityHolds?: unknown[] };
let rows: Run[] = [];
const writes: {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}[] = [];
let transactionTail = Promise.resolve();
const rawCalls: string[] = [];
let rawRows: Run[] = [];
let inventoryReads = 0;
let batchReads = 0;
const tx = {
  $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join("?");
    rawCalls.push(sql);
    if (!sql.includes('UPDATE "ProviderUpdateRun"')) return 0;
    // The heartbeat must never wait for a provider that is saving.
    assert.match(sql, /FOR UPDATE SKIP LOCKED/);
    const [updatedAt, batchId] = values as [string, string];
    writes.push({ where: { batchId }, data: { updatedAt } });
    const matches = rows.filter(
      (row) => active(row) && row.batchId === batchId,
    );
    matches.forEach((row) => (row.updatedAt = new Date(updatedAt)));
    return matches.length;
  },
  providerUpdateRun: {
    groupBy: async () =>
      [...new Set(rows.filter(active).map((row) => row.batchId))].map(
        (batchId) => ({
          batchId,
          _max: {
            updatedAt: new Date(
              Math.max(
                ...rows
                  .filter((row) => row.batchId === batchId && active(row))
                  .map((row) => +row.updatedAt),
              ),
            ),
          },
        }),
      ),
    findFirst: async () => rows.find(active) ?? null,
    createManyAndReturn: async ({
      data,
    }: {
      data: Omit<Run, "id" | "status" | "updatedAt">[];
    }) => {
      const created = data.map((row, index) => ({
        ...row,
        id: rows.length + index + 1,
        status: "QUEUED" as const,
        updatedAt: new Date(),
      }));
      rows.push(...created);
      return created;
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { id?: number; batchId?: string | { in: string[] } };
      data: Record<string, unknown>;
    }) => {
      writes.push({ where, data });
      const matches = rows.filter(
        (row) =>
          active(row) &&
          (!where.id || row.id === where.id) &&
          (!where.batchId ||
            (typeof where.batchId === "string"
              ? row.batchId === where.batchId
              : where.batchId.in.includes(row.batchId))),
      );
      matches.forEach((row) =>
        Object.assign(row, data, { updatedAt: new Date() }),
      );
      return { count: matches.length };
    },
  },
};
function active(row: Run) {
  return row.status === "QUEUED" || row.status === "RUNNING";
}
const count = async () => {
  inventoryReads++;
  return 1;
};
const mockDb = {
  ...tx,
  $queryRaw: async (query: TemplateStringsArray) => {
    if (query.join("").includes('WHERE run."batchId"')) batchReads++;
    return rawRows;
  },
  $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => {
    // Serial transaction emulator; the separate local PostgreSQL check covers
    // the actual advisory lock across independent DB connections.
    const previous = transactionTail;
    let release = () => {};
    transactionTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await callback(tx);
    } finally {
      release();
    }
  },
  movie: { count },
  showing: { count },
  city: { count },
  cinema: {
    count,
    groupBy: async () => {
      inventoryReads++;
      return [];
    },
    updateMany: async () => ({ count: 0 }),
  },
};
mock.module("@waslaeuftin/db/client", () => ({ db: mockDb }));
let releaseFetch = () => {};
let fetchGate = Promise.resolve();
let gatedProvider: string | undefined;
let fetchError: unknown;
let fetchProgress: FetchProgressReporter | undefined;
let persistProgress: ResolveProgressReporter | undefined;
let includeCatalog = false;
let heldShowings = 0;
let failedCinemaIds: number[] = [];
let persistCalls = 0;
let catalogueWrites = 0;
let persistGate = Promise.resolve();
let ownerGate = Promise.resolve();
const createFetcher = (name: string) => ({
  name,
  cinemaWhere: {},
  fetch: async (progress?: FetchProgressReporter) => {
    fetchProgress = progress;
    if (!gatedProvider || gatedProvider === name) await fetchGate;
    if (fetchError) throw fetchError;
    return {
      movies: [],
      showings: [],
      fetchedCinemaIds: includeCatalog ? [1] : [],
      failedCinemaIds,
    };
  },
});
const providerFetchers = ["One", "Two"].map(createFetcher);
mock.module("@waslaeuftin/helpers/catalogUpdater/providerFetchers", () => ({
  providerFetchers,
}));
mock.module(
  "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog",
  () => ({
    resolveAndPersistCatalog: async (
      _catalogs: unknown,
      progress?: ResolveProgressReporter,
    ) => {
      if (!includeCatalog) throw new Error("Unexpected persistence");
      persistCalls++;
      persistProgress = progress;
      await persistGate;
      const owner = rows.find((row) => row.status === "RUNNING");
      await progress?.assertOwner?.({
        $queryRaw: async (
          strings: TemplateStringsArray,
          id: number,
          batchId: string,
        ) => {
          assert.match(strings.join("?"), /status = 'RUNNING'\s+FOR UPDATE/);
          assert.equal(id, owner?.id);
          assert.equal(batchId, owner?.batchId);
          await ownerGate;
          return owner ? [{ id: owner.id }] : [];
        },
      } as unknown as Parameters<
        NonNullable<ResolveProgressReporter["assertOwner"]>
      >[0]);
      catalogueWrites++;
      return {
        heldShowings,
        identityHolds: Array.from({ length: heldShowings }, () => ({
          cinemaId: 1,
          dateTime: "2027-01-28T13:00:00.000Z",
          movieId: 2,
          previousMovieId: 1,
          reason: "Changed film",
        })),
        totalShowings: 0,
        canonicalMovies: 0,
        tmdbMatched: 0,
        tmdbUnmatched: 0,
      };
    },
  }),
);
const runner =
  await import("@waslaeuftin/helpers/catalogUpdater/providerUpdateRunner");
const old = new Date(Date.now() - 31 * 60_000);
rows = [
  {
    id: 1,
    batchId: "healthy",
    provider: "One",
    trigger: "manual",
    status: "RUNNING",
    updatedAt: new Date(),
  },
  {
    id: 2,
    batchId: "healthy",
    provider: "Two",
    trigger: "manual",
    status: "QUEUED",
    updatedAt: old,
  },
  {
    id: 3,
    batchId: "orphan",
    provider: "One",
    trigger: "cli",
    status: "RUNNING",
    updatedAt: old,
  },
  {
    id: 4,
    batchId: "orphan",
    provider: "Two",
    trigger: "cli",
    status: "QUEUED",
    updatedAt: old,
  },
];
assert.equal(await runner.failInterruptedRuns(), 2);
assert.equal(rows[0]?.status, "RUNNING");
assert.equal(rows[1]?.status, "QUEUED");
assert.ok(rows.slice(2).every((row) => row.status === "FAILED"));

rows = [];
fetchGate = new Promise<void>((resolve) => {
  releaseFetch = resolve;
});
let heartbeat: (() => void) | undefined;
const timerSpy = spyOn(globalThis, "setInterval").mockImplementation(((
  callback: () => void,
) => {
  heartbeat = callback;
  return { unref() {} };
}) as unknown as typeof setInterval);
const starts = await Promise.all([
  runner.startProviderUpdates({ trigger: "manual" }),
  runner.startProviderUpdates({ trigger: "cron" }),
  runner.runProviderUpdates({}).then(
    () => "unexpected",
    () => "blocked",
  ),
]);
assert.equal(
  starts.filter((result) => typeof result === "object" && result.started)
    .length,
  1,
);
assert.equal(starts[2], "blocked");
assert.equal(rows.length, 2);
assert.ok(rawCalls.some((sql) => sql.includes("pg_advisory_xact_lock")));
rows.forEach((row) => {
  row.updatedAt = old;
});
assert.ok(heartbeat);
heartbeat();
await transactionTail;
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(rows.every((row) => +row.updatedAt > +old));
assert.equal(await runner.failInterruptedRuns(), 0);
assert.ok(
  writes.some(
    ({ where, data }) =>
      typeof where.batchId === "string" && typeof data.updatedAt === "string",
  ),
);
releaseFetch();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(rows.every((row) => row.status === "SUCCEEDED"));
timerSpy.mockRestore();

// Simulate a suspended owner resuming after another process reclaimed it.
fetchGate = new Promise<void>((resolve) => {
  releaseFetch = resolve;
});
const abandoned = runner.runProviderUpdates({ providers: ["One"] });
await new Promise((resolve) => setTimeout(resolve, 0));
rows.filter(active).forEach((row) => {
  row.updatedAt = old;
});
assert.equal(await runner.failInterruptedRuns(), 1);
releaseFetch();
assert.deepEqual((await abandoned).failedProviders, ["One"]);
assert.equal(rows.at(-1)?.status, "FAILED");
assert.equal(
  rows.at(-1)?.error,
  "Abandoned: no batch heartbeat for 30 minutes.",
);

// A fetch that never settles cannot keep either running or queued rows alive.
// Capture only the long deadline; short scheduling waits keep using real timers.
const realSetTimeout = globalThis.setTimeout;
let deadlines: (() => void)[] = [];
const expireProviders = () => {
  deadlines.forEach((expire) => expire());
  deadlines = [];
};
const deadlineSpy = spyOn(globalThis, "setTimeout").mockImplementation(((
  callback: () => void,
  delay: number,
) => {
  if (delay < 60_000) return realSetTimeout(callback, delay);
  assert.equal(delay, 2 * 60 * 60_000);
  deadlines.push(callback);
  return { unref() {} };
}) as unknown as typeof setTimeout);
const boundedHeartbeatSpy = spyOn(globalThis, "setInterval").mockImplementation(
  ((callback: () => void) => {
    heartbeat = callback;
    return { unref() {} };
  }) as unknown as typeof setInterval,
);
fetchGate = new Promise<void>((resolve) => {
  releaseFetch = resolve;
});
const stuck = runner.runProviderUpdates({});
await new Promise((resolve) => setTimeout(resolve, 0));
const lateProgress = fetchProgress;
const lateHeartbeat = heartbeat;
const releaseLateFetch = releaseFetch;
const fetchRows = rows.slice(-2);
assert.deepEqual(
  fetchRows.map((row) => row.status),
  ["RUNNING", "RUNNING"],
);
assert.equal(deadlines.length, 2);
// A heartbeat already waiting for the reservation lock must not renew later.
let releaseHeartbeatLock = () => {};
transactionTail = new Promise<void>((resolve) => {
  releaseHeartbeatLock = resolve;
});
heartbeat?.();
const beforeExpiredHeartbeat = writes.length;
expireProviders();
await new Promise((resolve) => setTimeout(resolve, 0));
releaseHeartbeatLock();
assert.deepEqual((await stuck).failedProviders, ["One", "Two"]);
assert.ok(fetchRows.every((row) => row.status === "FAILED"));
assert.ok(
  fetchRows.every(
    (row) => row.error === "Provider runtime limit exceeded (2 hours).",
  ),
);
assert.ok(
  writes.slice(beforeExpiredHeartbeat).every(({ data }) => !data.updatedAt),
);

// Providers run in parallel: one that hangs uses up only its own time.
gatedProvider = "One";
fetchGate = new Promise<void>((resolve) => {
  releaseFetch = resolve;
});
const oneStuck = runner.runProviderUpdates({});
await new Promise((resolve) => setTimeout(resolve, 0));
assert.deepEqual(
  rows.slice(-2).map((row) => row.status),
  ["RUNNING", "SUCCEEDED"],
);
expireProviders();
assert.deepEqual((await oneStuck).failedProviders, ["One"]);
assert.deepEqual(
  rows.slice(-2).map((row) => row.status),
  ["FAILED", "SUCCEEDED"],
);
releaseFetch();
gatedProvider = undefined;

// At most eight providers run at once. A queued one starts when a slot frees up
// and gets its full runtime from then on.
providerFetchers.push(
  ...["3", "4", "5", "6", "7", "8", "9"].map((name) => createFetcher(name)),
);
fetchGate = new Promise<void>((resolve) => {
  releaseFetch = resolve;
});
deadlines = [];
const crowded = runner.runProviderUpdates({});
await new Promise((resolve) => setTimeout(resolve, 0));
const crowdedStatuses = () => rows.slice(-9).map((row) => row.status);
assert.deepEqual(crowdedStatuses(), [
  ...Array<string>(8).fill("RUNNING"),
  "QUEUED",
]);
deadlines.shift()!();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.deepEqual(crowdedStatuses(), [
  "FAILED",
  ...Array<string>(8).fill("RUNNING"),
]);
assert.equal(deadlines.length, 8);
releaseFetch();
assert.deepEqual((await crowded).failedProviders, ["One"]);
providerFetchers.length = 2;
deadlines = [];

// A replacement can reserve immediately, while the old fetch is still pending.
fetchGate = new Promise<void>((resolve) => {
  releaseFetch = resolve;
});
const replacement = runner.runProviderUpdates({ providers: ["One"] });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(rows.at(-1)?.status, "RUNNING");
assert.notEqual(rows.at(-1)?.batchId, fetchRows[0]?.batchId);
const beforeLateReturn = writes.length;
await lateProgress?.onCinemasSelected(100);
await lateProgress?.onChunkProcessed(100, 0);
lateHeartbeat?.();
includeCatalog = true;
releaseLateFetch();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(writes.length, beforeLateReturn);
assert.equal(persistCalls, 0);
assert.ok(fetchRows.every((row) => row.status === "FAILED"));
assert.equal(rows.at(-1)?.status, "RUNNING");
includeCatalog = false;
releaseFetch();
assert.deepEqual((await replacement).failedProviders, []);

// Existing row-token/status/lock fencing still admits a healthy persistence.
fetchGate = Promise.resolve();
includeCatalog = true;
assert.deepEqual(
  (await runner.runProviderUpdates({ providers: ["One"] })).failedProviders,
  [],
);
assert.equal(catalogueWrites, 1);

// Enrichment that returns after the deadline cannot start a programme write;
// even its saved phase/progress callbacks must not renew the old lease.
let releasePersist = () => {};
persistGate = new Promise<void>((resolve) => {
  releasePersist = resolve;
});
const enriching = runner.runProviderUpdates({ providers: ["One"] });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(persistCalls, 2);
expireProviders();
assert.deepEqual((await enriching).failedProviders, ["One"]);
const beforeLatePersist = writes.length;
await persistProgress?.onPhase("persisting", 1);
await persistProgress?.onProgress(1);
releasePersist();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(catalogueWrites, 1);
assert.equal(writes.length, beforeLatePersist);

// A lock acquired just after expiry must not authorize the pending write.
persistGate = Promise.resolve();
let releaseOwner = () => {};
ownerGate = new Promise<void>((resolve) => {
  releaseOwner = resolve;
});
const waitingForOwner = runner.runProviderUpdates({ providers: ["One"] });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(persistCalls, 3);
expireProviders();
assert.deepEqual((await waitingForOwner).failedProviders, ["One"]);
releaseOwner();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(catalogueWrites, 1);
ownerGate = Promise.resolve();

// The clock guard works before the deadline timer fires (suspended process).
fetchGate = new Promise<void>((resolve) => {
  releaseFetch = resolve;
});
const suspended = runner.runProviderUpdates({ providers: ["One"] });
await new Promise((resolve) => setTimeout(resolve, 0));
const clock = spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 60 * 60_000);
const beforeSuspended = writes.length;
await fetchProgress?.onChunkProcessed(1, 0);
assert.equal(writes.length, beforeSuspended);
releaseFetch();
assert.deepEqual((await suspended).failedProviders, ["One"]);
assert.equal(catalogueWrites, 1);
assert.equal(rows.at(-1)?.error, "Provider runtime limit exceeded (2 hours).");
clock.mockRestore();
deadlineSpy.mockRestore();
boundedHeartbeatSpy.mockRestore();
persistGate = Promise.resolve();

includeCatalog = true;
heldShowings = 7;
failedCinemaIds = [2, 3];
const partial = await runner.runProviderUpdates({ providers: ["One"] });
assert.deepEqual(partial.failedProviders, []);
assert.deepEqual(partial.partialProviders, ["One"]);
assert.equal(rows.at(-1)?.status, "PARTIAL");
assert.equal(rows.at(-1)?.identityHolds?.length, 7);
assert.equal(
  rows.at(-1)?.error,
  "2 failed cinemas; 7 screenings held for identity review",
);
includeCatalog = false;
heldShowings = 0;
assert.deepEqual(
  (await runner.runProviderUpdates({ providers: ["One"] })).failedProviders,
  ["One"],
);
assert.equal(rows.at(-1)?.status, "FAILED");
failedCinemaIds = [];

const secretError = new Error(
  "secret URL https://user:password@example.invalid/?token=secret",
);
Object.assign(secretError, { name: "secret name", stack: "secret stack" });
fetchError = secretError;
const failed = await runner.runProviderUpdates({ providers: ["One"] });
assert.deepEqual(failed.failedProviders, ["One"]);
assert.equal(rows.at(-1)?.error, "Error");
assert.ok(
  notices.some((notice) => /Provider One, run \d+: Error/.test(notice)),
);
assert.ok(!JSON.stringify([...notices, ...logs]).includes("secret"));
assert.equal(
  runner.errorToString({
    toString() {
      throw new Error("do not stringify");
    },
  }),
  "UnknownError",
);

let cacheOptions: unknown;
mock.module("next/cache", () => ({
  unstable_cache: (
    callback: () => Promise<unknown>,
    _keys: string[],
    options: unknown,
  ) => {
    cacheOptions = options;
    let cached: Promise<unknown> | undefined;
    return () => (cached ??= callback());
  },
}));
const { getAdminInventory, getAdminRuns } =
  await import("@waslaeuftin/app/admin/data");
await getAdminInventory();
const initialReads = inventoryReads;
await getAdminInventory();
assert.equal(inventoryReads, initialReads);
assert.deepEqual(cacheOptions, { revalidate: 60 });
assert.equal((await getAdminRuns()).latestRun, undefined);
assert.equal(batchReads, 0);
rawRows = rows.slice(-1);
assert.equal((await getAdminRuns()).latestBatch.length, 1);
assert.equal(batchReads, 1);
assert.equal(inventoryReads, initialReads);

// Registering a new server instance schedules recovery but performs no boot
// writes, even with nightly imports disabled. The scheduler itself is fake.
process.env.MOVIE_UPDATE_CRON = "off";
spyOn(console, "log").mockImplementation(() => undefined);
const scheduled: { expression: string; callback: () => Promise<unknown> }[] =
  [];
mock.module("node-cron", () => ({
  default: {
    schedule: (expression: string, callback: () => Promise<unknown>) => {
      scheduled.push({ expression, callback });
    },
  },
}));
mock.module("@sentry/nextjs", () => ({ captureException: () => undefined }));
mock.module("@waslaeuftin/db", () => ({ db: mockDb }));
mock.module(
  "@waslaeuftin/api/internal/notifications/runReminderMatching",
  () => ({ runReminderMatching: async () => ({ matched: 0, candidates: 0 }) }),
);
mock.module("@waslaeuftin/helpers/notifications/expoPushSender", () => ({
  createExpoPushSender: () => ({}),
}));
mock.module("@waslaeuftin/helpers/notifications/webPushSender", () => ({
  createWebPushSender: () => null,
}));
const beforeRegistration = rawCalls.length;
const { registerNodeJobs } = await import("@waslaeuftin/instrumentation-node");
await registerNodeJobs();
assert.equal(rawCalls.length, beforeRegistration);
const recovery = scheduled.find(
  ({ expression }) => expression === "*/5 * * * *",
);
assert.ok(recovery);
await recovery.callback();
assert.ok(rawCalls.length > beforeRegistration);
process.stdout.write("Runner safety checks passed.\n");
