import assert from "node:assert/strict";
import { mock, spyOn } from "bun:test";

import type { ProviderUpdateRun } from "@waslaeuftin/db";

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
> & { error?: string };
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
  $executeRaw: async (strings: TemplateStringsArray) => {
    rawCalls.push(strings.join("?"));
    return 0;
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
    findMany: async () => {
      batchReads++;
      return rawRows;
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
  $queryRaw: async () => rawRows,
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
let fetchError: unknown;
mock.module("@waslaeuftin/helpers/catalogUpdater/providerFetchers", () => ({
  providerFetchers: ["One", "Two"].map((name) => ({
    name,
    cinemaWhere: {},
    fetch: async () => {
      await fetchGate;
      if (fetchError) throw fetchError;
      return { movies: [], showings: [] };
    },
  })),
}));
mock.module(
  "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog",
  () => ({
    resolveAndPersistCatalog: async () => {
      throw new Error("Unexpected persistence");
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
      typeof where.batchId === "string" && data.updatedAt instanceof Date,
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
