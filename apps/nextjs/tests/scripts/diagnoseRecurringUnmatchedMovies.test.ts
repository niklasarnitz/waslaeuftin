import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { RecurringUnmatchedMovie } from "@waslaeuftin/scripts/diagnose-recurring-unmatched-movies";
import {
  parseDiagnosticArgs,
  recurringUnmatchedMoviesQuery,
} from "@waslaeuftin/scripts/diagnose-recurring-unmatched-movies";
import { TmdbMatchEvaluationSchema } from "@waslaeuftin/types/TmdbMatchEvaluation";

const asOf = new Date("2026-12-01T12:00:00.000Z");
const privateMarker = "PRIVATE-source-evidence-must-not-leak";

test("bounded CLI arguments reject write flags and invalid limits", () => {
  expect(parseDiagnosticArgs([])).toBe(50);
  expect(parseDiagnosticArgs(["--help"])).toBe("help");
  expect(parseDiagnosticArgs(["--limit", "1"])).toBe(1);
  expect(parseDiagnosticArgs(["--limit", "1000"])).toBe(1000);
  for (const args of [
    ["--apply"],
    ["--limit"],
    ["--limit", "0"],
    ["--limit", "-1"],
    ["--limit", "1.5"],
    ["--limit", "1e2"],
    ["--limit", "1001"],
    ["--limit", "9999999999999999999999"],
    ["--help", "--apply"],
    ["--limit", "2", "extra"],
  ])
    expect(() => parseDiagnosticArgs(args)).toThrow("Usage");
});

test("help and invalid arguments do not require database access", () => {
  for (const [args, expectedExitCode] of [
    [["--help"], 0],
    [["--apply"], 1],
  ] as const) {
    const result = Bun.spawnSync(
      [
        process.execPath,
        `${import.meta.dir}/../../scripts/diagnose-recurring-unmatched-movies.ts`,
        ...args,
      ],
      { env: { ...process.env, DATABASE_URL: "" } },
    );
    expect(result.exitCode).toBe(expectedExitCode);
    expect(result.stdout.toString() + result.stderr.toString()).toContain(
      "Usage",
    );
    expect(result.stderr.toString()).not.toContain("Missing DATABASE_URL");
  }
});

// Like the other script SQL regressions, opt in to a local disposable database,
// never the application DATABASE_URL. CTEs supply all data; no schema or writes.
const testDatabaseUrl = process.env.SCRIPT_AUDIT_TEST_DATABASE_URL;
describe.skipIf(!testDatabaseUrl)(
  "recurring unmatched diagnostic on PostgreSQL",
  () => {
    let db: (typeof import("@waslaeuftin/db/client"))["db"];
    let Prisma: (typeof import("@waslaeuftin/db"))["Prisma"];
    beforeAll(async () => {
      if (
        !["127.0.0.1", "localhost", "[::1]"].includes(
          new URL(testDatabaseUrl!).hostname,
        )
      )
        throw new Error("Diagnostic tests require a local disposable database");
      process.env.DATABASE_URL = testDatabaseUrl;
      ({ db } = await import("@waslaeuftin/db/client"));
      ({ Prisma } = await import("@waslaeuftin/db"));
    });
    afterAll(async () => {
      await db?.$disconnect();
    });

    const reasons =
      TmdbMatchEvaluationSchema.shape.decisionReason.unwrap().options;
    const evaluations = [
      ...reasons.map((decisionReason) => ({
        decisionReason,
        requestedTitle: privateMarker,
        candidates: [{ sourceQuery: privateMarker }],
      })),
      null,
      {},
      { decisionReason: privateMarker },
      [privateMarker],
      { decisionReason: { privateMarker } },
    ];

    const fixtures = () => Prisma.sql`
    WITH "Movie"(id, name, "tmdbMovieId") AS (
      VALUES (1, ' Same title ', NULL::int), (2, 'SAME TITLE', NULL::int),
        (3, 'Smaller', NULL::int), (4, 'same TITLE', 123),
        (5, 'Once', NULL::int), (6, 'Not future/listed', NULL::int),
        (7, 'Reasons', NULL::int), (8, 'Beta', NULL::int), (9, 'Alpha', NULL::int)
    ),
    data("movieId", "cinemaId", "dateTime", "isListed", "matchEvaluation") AS (
      SELECT movie, cinema, timestamp '2026-12-02' + n * interval '1 minute',
        true, '{"decisionReason":"ambiguous"}'::jsonb
      FROM (VALUES (1, 1, 1), (2, 2, 1), (3, 1, 2),
        (4, 1, 20), (5, 1, 1), (8, 1, 2), (8, 2, 2),
        (9, 1, 2), (9, 2, 2)) AS counts(movie, cinema, count)
      CROSS JOIN LATERAL generate_series(1, count) n
      UNION ALL
      SELECT 6, 1, time, listed, NULL::jsonb
      FROM (VALUES (timestamp '2026-12-01 11:59:59.999', true),
        (timestamp '2026-12-01 12:00:00', true),
        (timestamp '2026-12-02', true),
        (timestamp '2026-12-02', false),
        (timestamp '2026-12-03', false)) excluded(time, listed)
      UNION ALL
      SELECT 7, (n % 3)::int + 1,
        timestamp '2026-12-02' + n * interval '1 minute', true, evaluation
      FROM jsonb_array_elements(${JSON.stringify(evaluations)}::jsonb)
        WITH ORDINALITY AS decisions(evaluation, n)
      UNION ALL
      SELECT 7, 1, timestamp '2026-12-03', true, NULL::jsonb
    ),
    "Showing" AS (
      SELECT data.*, ${privateMarker} AS "sourceEvidence",
        ${privateMarker} AS "sourceMetadata", ${privateMarker} AS "bookingUrl",
        ${privateMarker} AS "rawMovieName"
      FROM data
    )
  `;

    const read = async (limit: number, cutoff = asOf) => {
      const query = await recurringUnmatchedMoviesQuery(cutoff, limit);
      return db.$transaction(async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return tx.$queryRaw<RecurringUnmatchedMovie[]>(Prisma.sql`
        ${fixtures()}
        SELECT * FROM (${query}) diagnostic
      `);
      });
    };

    test("SQL uses bound values and never projects raw source evidence", async () => {
      const query = await recurringUnmatchedMoviesQuery(asOf, 3);
      expect(query.values).toContain(asOf);
      expect(query.values).toContain(3);
      expect(query.text).not.toContain(asOf.toISOString());
      for (const column of [
        "sourceEvidence",
        "sourceMetadata",
        "rawMovieName",
        "bookingUrl",
        "providerFilmId",
        "candidates",
        "sourceQuery",
      ])
        expect(query.text).not.toContain(column);
      expect(query.text).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE)\b/i);
    });

    test("ranks title buckets across IDs and cinemas before limiting", async () => {
      const rows = await read(50);
      expect(rows.map((row) => row.titleBucket)).toEqual([
        "reasons",
        "alpha",
        "beta",
        "same title",
        "smaller",
      ]);
      expect(rows.map((row) => row.futureShowingCount)).toEqual([
        evaluations.length + 1,
        4,
        4,
        2,
        2,
      ]);
      expect(rows.map((row) => row.cinemaCount)).toEqual([3, 2, 2, 2, 1]);
      // Each cinema has only ONE showing, on its own unmatched Movie ID.
      expect(
        rows.find((row) => row.titleBucket === "same title"),
      ).toMatchObject({
        movieIds: [1, 2],
        titles: [" Same title ", "SAME TITLE"],
        futureShowingCount: 2,
        cinemaCount: 2,
      });
      expect(rows.find((row) => row.titleBucket === "smaller")).toMatchObject({
        firstShowing: new Date("2026-12-02T00:01:00Z"),
        lastShowing: new Date("2026-12-02T00:02:00Z"),
        rejectionReasons: [{ reason: "ambiguous", showingCount: 2 }],
      });
      expect(await read(2)).toEqual(rows.slice(0, 2));
      expect(await read(50, new Date("2027-01-01T00:00:00Z"))).toEqual([]);
    });

    test("reports stored reasons with complete per-showing coverage and no evidence leaks", async () => {
      const rows = await read(50);
      const reasonRow = rows.find((row) => row.titleBucket === "reasons")!;
      const counts = Object.fromEntries(
        reasonRow.rejectionReasons.map(({ reason, showingCount }) => [
          reason,
          showingCount,
        ]),
      );
      for (const reason of reasons.filter((reason) => reason !== "matched"))
        expect(counts[reason]).toBe(1);
      expect(counts["stored-match-on-unmatched-movie"]).toBe(1);
      expect(counts["not-recorded"]).toBe(2);
      expect(counts["reason-not-recorded"]).toBe(1);
      expect(counts["unrecognized-evaluation"]).toBe(3);
      for (const row of rows)
        expect(
          row.rejectionReasons.reduce(
            (sum, reason) => sum + reason.showingCount,
            0,
          ),
        ).toBe(row.futureShowingCount);
      const report = JSON.stringify(rows);
      expect(report).not.toContain(privateMarker);
      expect(report).not.toContain("sourceEvidence");
      expect(report).not.toContain("sourceQuery");
      expect(report).not.toContain("bookingUrl");
    });
  },
);
