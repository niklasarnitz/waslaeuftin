import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type {
  MatchingDashboardProps,
  MatchingProvider,
} from "@waslaeuftin/app/admin/_components/MatchingDashboard";
import { MatchingDashboard } from "@waslaeuftin/app/admin/_components/MatchingDashboard";
import { adminMatchingQuery } from "@waslaeuftin/app/admin/_components/matchingData";
import { TmdbMatchEvaluationSchema } from "@waslaeuftin/types/TmdbMatchEvaluation";

const asOf = new Date("2026-12-15T12:00:00Z");
const privateMarker = "https://private.example/source-secret";
const emptyProvider: MatchingProvider = {
  provider: "Empty",
  total: 0,
  unmatched: 0,
  outsideCohorts: 0,
  recentMatched: 0,
  recentRejected: 0,
  recentUnknown: 0,
  previousMatched: 0,
  previousRejected: 0,
  previousUnknown: 0,
  titles: [],
};
const render = (providers: MatchingProvider[]) =>
  renderToStaticMarkup(
    <MatchingDashboard asOf={asOf.toISOString()} providers={providers} />,
  );

test("pure component renders missing data, limitations and safe title text", () => {
  expect(render([])).toContain("No matching data available");
  const html = render([
    {
      ...emptyProvider,
      titles: [
        {
          movieId: 1,
          title: "<script>bad</script>",
          count: 1,
          reasons: [{ reason: "not-recorded", count: 1 }],
        },
      ],
    },
  ]);
  expect(html).toContain("No listed showings");
  expect(html).toContain("both weeks need known decisions");
  expect(html).toContain("&lt;script&gt;bad&lt;/script&gt;");
  expect(html).not.toContain("<script>");
  expect(html).toContain("not run history");
  expect(html).toContain("Unknown decisions are excluded");
});

test("rejection signal uses known decisions, not unknowns or unmatched movie counts", () => {
  const provider = {
    ...emptyProvider,
    recentMatched: 1,
    recentRejected: 3,
    recentUnknown: 40,
    previousMatched: 3,
    previousRejected: 1,
  };
  expect(render([provider])).toContain("75.0% rejected (3/4) · 40 unknown");
  expect(render([provider])).toContain("+50.0 percentage points");
  expect(
    render([{ ...provider, recentMatched: 3, recentRejected: 1 }]),
  ).toContain("0.0 percentage points");
  expect(
    render([{ ...provider, recentMatched: 4, recentRejected: 0 }]),
  ).toContain("-25.0 percentage points");
});

// Explicit opt-in only. Never use the application's DATABASE_URL. The command
// below supplies a disposable pg_virtualenv URL; CTE fixtures require no schema.
const testUrl = process.env.ADMIN_MATCHING_TEST_DATABASE_URL;
describe.skipIf(!testUrl)("admin matching PostgreSQL regressions", () => {
  let db: (typeof import("@waslaeuftin/db/client"))["db"];
  let Prisma: (typeof import("@waslaeuftin/db"))["Prisma"];
  beforeAll(async () => {
    if (
      !["127.0.0.1", "localhost", "[::1]"].includes(new URL(testUrl!).hostname)
    )
      throw new Error("Admin tests require a local disposable database");
    process.env.DATABASE_URL = testUrl;
    ({ db } = await import("@waslaeuftin/db/client"));
    ({ Prisma } = await import("@waslaeuftin/db"));
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  const reasons =
    TmdbMatchEvaluationSchema.shape.decisionReason.unwrap().options;
  const row = (overrides: Record<string, unknown> = {}) => ({
    movieId: 1,
    cinemaId: 1,
    sourceProvider: "A",
    dateTime: "2026-12-16T12:00:00",
    isListed: true,
    matchEvaluatedAt: "2026-12-15T12:00:00",
    matchEvaluation: {
      decisionReason: "ambiguous",
      candidates: [{ sourceQuery: privateMarker }],
    },
    ...overrides,
  });
  const read = async (
    rows: ReturnType<typeof row>[],
    providers = ["A", "B", "Empty"],
  ) => {
    const query = await adminMatchingQuery(asOf, providers);
    return db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return tx.$queryRaw<MatchingDashboardProps["providers"]>(Prisma.sql`
        WITH "Movie" AS (
          SELECT n AS id, 'Title ' || n AS name, CASE WHEN n = 2 THEN 123 END AS "tmdbMovieId"
          FROM generate_series(1, 30) n
        ), "Showing" AS (
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS s(
            "movieId" int, "cinemaId" int, "sourceProvider" text, "dateTime" timestamp,
            "isListed" boolean, "matchEvaluatedAt" timestamp, "matchEvaluation" jsonb
          )
        ) SELECT * FROM (${query}) dashboard
      `);
    });
  };

  test("two cohorts use exact boundaries, missing outcomes and provider isolation", async () => {
    const results = await read([
      row({ matchEvaluatedAt: "2026-12-08T12:00:00" }), // recent inclusive
      row({ movieId: 2, matchEvaluation: { decisionReason: "matched" } }),
      row({ matchEvaluatedAt: "2026-12-08T11:59:59.999" }),
      row({
        matchEvaluatedAt: "2026-12-01T12:00:00",
        matchEvaluation: { decisionReason: "matched" },
      }),
      row({ matchEvaluatedAt: "2026-12-01T11:59:59.999" }),
      row({ matchEvaluatedAt: null }),
      row({ matchEvaluatedAt: "2026-12-15T12:00:00.001" }),
      row({ matchEvaluation: null }),
      row({ sourceProvider: "B" }),
      row({ sourceProvider: null }),
      row({ sourceProvider: privateMarker }),
      row({ dateTime: "2026-12-15T12:00:00" }), // excluded equality
      row({ dateTime: "2027-01-12T12:00:00" }), // included end
      row({ dateTime: "2027-01-12T12:00:00.001" }),
      row({ isListed: false }),
      row({ dateTime: "2020-01-01" }),
    ]);
    expect(results.find(({ provider }) => provider === "A")).toMatchObject({
      total: 9,
      unmatched: 8,
      recentMatched: 1,
      recentRejected: 2,
      recentUnknown: 1,
      previousMatched: 1,
      previousRejected: 1,
      previousUnknown: 0,
      outsideCohorts: 3,
    });
    expect(results.find(({ provider }) => provider === "B")).toMatchObject({
      total: 1,
      recentRejected: 1,
    });
    expect(
      results.find(({ provider }) => provider === "Unknown / legacy"),
    ).toMatchObject({ total: 2 });
    expect(results.find(({ provider }) => provider === "Empty")).toEqual(
      emptyProvider,
    );
    expect(JSON.stringify(results)).not.toContain(privateMarker);
  });

  test("all reasons are allowlisted; malformed, absent and inconsistent decisions stay visible", async () => {
    const evaluations = [
      ...reasons.map((decisionReason) => ({
        decisionReason,
        requestedTitle: privateMarker,
      })),
      null,
      {},
      { decisionReason: privateMarker },
      [privateMarker],
      { decisionReason: {} },
    ];
    const results = await read(
      evaluations.map((matchEvaluation) => row({ matchEvaluation })),
    );
    const a = results.find(({ provider }) => provider === "A")!;
    expect(a.recentMatched).toBe(1);
    expect(a.recentRejected).toBe(reasons.length - 1);
    expect(a.recentUnknown).toBe(5);
    expect(a.titles).toHaveLength(1);
    const counts = Object.fromEntries(
      a.titles[0]!.reasons.map(({ reason, count }) => [reason, count]),
    );
    for (const reason of reasons.filter((reason) => reason !== "matched"))
      expect(counts[reason]).toBe(1);
    expect(counts["stored-match-on-unmatched-movie"]).toBe(1);
    expect(counts["not-recorded"]).toBe(1);
    expect(counts["reason-not-recorded"]).toBe(1);
    expect(counts["unrecognized-evaluation"]).toBe(3);
    expect(JSON.stringify(results)).not.toContain(privateMarker);
    expect(
      a.titles[0]!.reasons.reduce((sum, reason) => sum + reason.count, 0),
    ).toBe(a.unmatched);
  });

  test("ranks before top-ten limit per provider and handles no configured providers", async () => {
    const rows = Array.from({ length: 15 }, (_, i) => row({ movieId: i + 3 }));
    rows.push(...Array.from({ length: 4 }, () => row({ movieId: 17 })));
    rows.push(row({ sourceProvider: "B", movieId: 30 }));
    const results = await read(rows);
    const a = results.find(({ provider }) => provider === "A")!;
    expect(a.unmatched).toBe(19);
    expect(a.titles).toHaveLength(10);
    expect(a.titles[0]).toMatchObject({ movieId: 17, count: 5 });
    expect(
      results.find(({ provider }) => provider === "B")!.titles,
    ).toHaveLength(1);
    expect(await read([], [])).toEqual([]);
    expect(await read([])).toHaveLength(3);
  });

  test("query is parameterized and projects no private source fields", async () => {
    const query = await adminMatchingQuery(asOf, ["A"]);
    expect(query.values).toContain(asOf);
    expect(query.text).not.toContain(asOf.toISOString());
    expect(query.text).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE)\b/i);
    for (const forbidden of [
      "sourceEvidence",
      "sourceMetadata",
      "bookingUrl",
      "candidates",
      "sourceQuery",
      "rawMovieName",
    ])
      expect(query.text).not.toContain(forbidden);
  });
});
