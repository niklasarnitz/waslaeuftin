import { expect, mock, test } from "bun:test";

import type {
  FetchProgressReporter,
  ProviderFetchOptions,
} from "@waslaeuftin/helpers/catalogUpdater/fetchHelpers";

let trigger = "manual";
let finish: (() => void) | undefined;
const optionsSeen: ProviderFetchOptions[] = [];
const selectedCounts: number[] = [];
let includeSchedule = false;
let confirmedEmpty = false;
let failPersistence = false;
let partialFetch = false;
let finalStatus = "";
const operations: string[] = [];

const mockDb = {
  $executeRaw: async () => 0,
  cinema: {
    updateMany: async () => {
      operations.push("outside-freshness");
      return { count: 1 };
    },
  },
  providerUpdateRun: {
    groupBy: async () => [],
    updateMany: async ({
      where,
      data,
    }: {
      where: { id?: number };
      data: { status?: string };
    }) => {
      if (
        where.id &&
        (data.status === "SUCCEEDED" ||
          data.status === "FAILED" ||
          data.status === "PARTIAL")
      ) {
        finalStatus = data.status;
        finish?.();
      }
      return { count: 1 };
    },
    findFirst: async () => null,
    createManyAndReturn: async ({
      data,
    }: {
      data: { trigger: string; batchId: string }[];
    }) => {
      trigger = data[0]?.trigger ?? "";
      return [
        { id: 1, provider: "TestProvider", trigger, batchId: data[0]?.batchId },
      ];
    },
  },
};
mock.module("@waslaeuftin/db/client", () => ({
  db: {
    ...mockDb,
    $transaction: async (callback: (tx: typeof mockDb) => Promise<unknown>) =>
      callback(mockDb),
  },
}));
mock.module(
  "@waslaeuftin/helpers/notifications/sendPushoverNotification",
  () => ({ sendPushoverNotification: async () => undefined }),
);
mock.module("@waslaeuftin/helpers/catalogUpdater/providerFetchers", () => ({
  providerFetchers: [
    {
      name: "TestProvider",
      fetch: async (
        progress?: FetchProgressReporter,
        options?: ProviderFetchOptions,
      ) => {
        const { shouldFetchCinema } =
          await import("@waslaeuftin/helpers/catalogUpdater/fetchHelpers");
        const count = [new Date()].filter((date) =>
          shouldFetchCinema(date, options),
        ).length;
        selectedCounts.push(count);
        optionsSeen.push(options ?? {});
        await progress?.onCinemasSelected(count);
        return includeSchedule
          ? {
              fetchedCinemaIds: [1],
              failedCinemaIds: partialFetch ? [2] : [],
              movies: [],
              showings: confirmedEmpty
                ? []
                : [
                    {
                      cinemaId: 1,
                      movieName: "Film",
                      dateTime: new Date(),
                      showingAdditionalData: [],
                    },
                  ],
            }
          : { movies: [], showings: [] };
      },
    },
  ],
}));

// No catalog is persisted in this test; avoid loading enrichment services.
mock.module(
  "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog",
  () => ({
    resolveAndPersistCatalog: async () => {
      if (!includeSchedule) throw new Error("Unexpected persistence");
      operations.push("persistence");
      if (failPersistence) throw new Error("Schedule could not be saved");
      // The persister, not the runner, owns the transactional freshness stamp.
      operations.push("freshness");
      return {
        totalShowings: 1,
        canonicalMovies: 1,
        tmdbMatched: 0,
        tmdbUnmatched: 1,
      };
    },
  }),
);

test("manual Run selects recently fetched cinemas; cron keeps the freshness filter", async () => {
  const { startProviderUpdates } =
    await import("@waslaeuftin/helpers/catalogUpdater/providerUpdateRunner");
  for (const runTrigger of ["manual", "cron"] as const) {
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    expect(
      (
        await startProviderUpdates({
          trigger: runTrigger,
          providers: ["TestProvider"],
        })
      ).started,
    ).toBe(true);
    await done;
    // Let executeBatch finish its bookkeeping after the success update.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(optionsSeen).toEqual([{ force: true }, { force: false }]);
  expect(selectedCounts).toEqual([1, 0]);
});

test("persistence owns freshness, including confirmed-empty programmes", async () => {
  const { startProviderUpdates } =
    await import("@waslaeuftin/helpers/catalogUpdater/providerUpdateRunner");
  includeSchedule = true;
  for (const [empty, fail] of [
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ] as const) {
    confirmedEmpty = empty;
    failPersistence = fail;
    operations.length = 0;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    expect(
      (
        await startProviderUpdates({
          trigger: "manual",
          providers: ["TestProvider"],
        })
      ).started,
    ).toBe(true);
    await done;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(operations).toEqual(
      fail ? ["persistence"] : ["persistence", "freshness"],
    );
    expect(finalStatus).toBe(fail ? "FAILED" : "SUCCEEDED");
  }
  includeSchedule = false;
  confirmedEmpty = false;
  failPersistence = false;
});

test("CLI persists successful venues but reports an incomplete provider", async () => {
  const { runProviderUpdates } =
    await import("@waslaeuftin/helpers/catalogUpdater/providerUpdateRunner");
  includeSchedule = partialFetch = true;
  operations.length = 0;
  try {
    const result = await runProviderUpdates({ retryUnmatched: true });
    expect(result.failedProviders).toEqual([]);
    expect(result.partialProviders).toEqual(["TestProvider"]);
    expect(operations).toEqual(["persistence", "freshness"]);
    expect(finalStatus).toBe("PARTIAL");
    expect(optionsSeen.at(-1)?.force).toBe(true);
  } finally {
    includeSchedule = partialFetch = false;
  }
});
