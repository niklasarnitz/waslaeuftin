import { mock } from "bun:test";
import { renderToReadableStream } from "react-dom/server";

import type { AdminRun } from "@waslaeuftin/app/admin/_components/runData";

export const identityHold = {
  cinemaId: 42,
  dateTime: "2026-12-29T19:30:00.000Z",
  movieId: 123,
  previousMovieId: 98,
  reason: "Incoming movie conflicts with the existing screening.",
};

export function fixtureRun(overrides: Partial<AdminRun> = {}): AdminRun {
  return {
    id: 101,
    batchId: "fixture",
    provider: "Fixture Cinema",
    trigger: "manual",
    status: "PARTIAL",
    phase: "DONE",
    phaseTotal: 1,
    phaseDone: 1,
    cinemasTotal: 4,
    cinemasProcessed: 4,
    cinemasFailed: 0,
    moviesFetched: 20,
    showingsFetched: 120,
    showingsCreated: 118,
    canonicalMovies: 20,
    tmdbMatched: 18,
    tmdbUnmatched: 2,
    error: null,
    identityHoldCount: 2,
    identityHolds: [
      identityHold,
      {
        ...identityHold,
        dateTime: "2026-12-30T16:00:00.000Z",
        movieId: 124,
        previousMovieId: null,
        reason: "Movie identity could not be resolved safely.",
      },
    ],
    queuedAt: new Date("2026-12-29T12:00:00Z"),
    startedAt: new Date("2026-12-29T12:00:01Z"),
    finishedAt: new Date("2026-12-29T12:00:31Z"),
    updatedAt: new Date("2026-12-29T12:00:31Z"),
    ...overrides,
  };
}

let fixtureRuns = [fixtureRun()];

// Mock every boundary with side effects BEFORE importing the actual page.
// This fixture never imports the database client or starts the application.
mock.module("@waslaeuftin/db/client", () => ({
  db: new Proxy(
    {},
    {
      get() {
        throw new Error("Database access is forbidden in the admin fixture");
      },
    },
  ),
}));
mock.module("@waslaeuftin/app/admin/data", () => ({
  getAdminRuns: async () => ({
    runs: fixtureRuns,
    latestRun: fixtureRuns[0],
    latestBatch: fixtureRuns.filter(({ batchId }) => batchId === "fixture"),
  }),
  getAdminInventory: async () => ({
    movieCount: 200,
    cinemaCount: 4,
    cityCount: 2,
    cinemaCountries: [{ country: "GERMANY" }],
    providers: [
      {
        provider: "Fixture Cinema",
        cinemasByCountry: [{ country: "GERMANY", _count: { _all: 4 } }],
      },
    ],
  }),
  getAdminShowingCount: async () => ({
    count: 120,
    countedAt: "2026-12-29T12:00:31Z",
  }),
  getAdminMatching: async () => ({
    asOf: "2026-12-29T12:00:31Z",
    providers: [],
  }),
}));
mock.module("@waslaeuftin/helpers/auth/authOptions", () => ({
  isAdminAuthConfigured: () => true,
}));
mock.module("@waslaeuftin/helpers/auth/getAdminSession", () => ({
  getAdminSession: async () => ({ user: { name: "Local fixture admin" } }),
}));
mock.module("@waslaeuftin/app/admin/_components/AuthButtons", () => ({
  SignInButton: () => <button>Sign in</button>,
  SignOutButton: () => <button>Sign out</button>,
}));
mock.module("@waslaeuftin/app/admin/_components/StartUpdateButton", () => ({
  StartUpdateButton: ({
    label,
    disabled,
  }: {
    label: string;
    disabled: boolean;
  }) => <button disabled={disabled}>{label}</button>,
}));
mock.module("@waslaeuftin/app/admin/_components/AutoRefresh", () => ({
  AutoRefresh: () => null,
}));

export async function renderAdminFixture(runs = [fixtureRun()]) {
  fixtureRuns = runs;
  const { default: AdminPage } = await import("@waslaeuftin/app/admin/page");
  const stream = await renderToReadableStream(
    await AdminPage({ searchParams: Promise.resolve({}) }),
  );
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}
