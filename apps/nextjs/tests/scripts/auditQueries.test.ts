import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { Prisma as PrismaTypes } from "@waslaeuftin/db";
import type { RepairTargetSlot } from "@waslaeuftin/scripts/audit-queries";

// Opt in explicitly, never with the application's possibly production URL.
const testDatabaseUrl = process.env.SCRIPT_AUDIT_TEST_DATABASE_URL;
describe.skipIf(!testDatabaseUrl)("script queries on PostgreSQL", () => {
  let db: (typeof import("@waslaeuftin/db/client"))["db"];
  let Prisma: (typeof import("@waslaeuftin/db"))["Prisma"];
  let queries: typeof import("@waslaeuftin/scripts/audit-queries");
  beforeAll(async () => {
    if (
      !["127.0.0.1", "localhost", "[::1]"].includes(
        new URL(testDatabaseUrl!).hostname,
      )
    )
      throw new Error("Audit tests require a local disposable database");
    process.env.DATABASE_URL = testDatabaseUrl;
    ({ db } = await import("@waslaeuftin/db/client"));
    ({ Prisma } = await import("@waslaeuftin/db"));
    queries = await import("@waslaeuftin/scripts/audit-queries");
  });
  afterAll(async () => {
    await db?.$disconnect();
  });
  const read = <T = unknown[]>(query: PrismaTypes.Sql) =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return tx.$queryRaw<T>(query);
    });
  // CTE fixtures shadow tables without writes, even to temporary tables.
  const fixtures = () => Prisma.sql`
    WITH "City"(id, name) AS (VALUES (1, 'A'), (2, 'B')),
    "Cinema" AS (
      SELECT id, 'Cinema ' || id AS name, 'cinema-' || id AS slug,
        CASE WHEN id = 6 THEN 2 ELSE 1 END AS "cityId",
        CASE WHEN id = 1 THEN 1 END AS "comtradaCineOrderMetadataId",
        id IN (1, 2, 3) AS "isKinoTicketsExpress",
        NULL::int AS "kinoHeldCinemasMetadataId",
        NULL::int AS "cinemaxxVueCinemasMetadataId",
        NULL::text AS "premiumKinoSubdomain",
        NULL::int AS "cineStarCinemaId",
        NULL::text AS "cineplexCinemaId",
        NULL::text AS "cineplexxAtCinemaId",
        NULL::text AS "myVueCinemaId",
        NULL::text AS "everymanCinemaId",
        NULL::text AS "italyProvider",
        NULL::text AS "showcaseCinemaId",
        NULL::text AS "picturehouseCinemaId",
        NULL::text AS "odeonCinemaId",
        NULL::text AS "cineworldCinemaId",
        NULL::text AS "merlinSlug",
        NULL::text AS "picturedromeSlug",
        NULL::text AS "reelSlug",
        NULL::text AS "welshIndependentSlug",
        NULL::text AS "irelandProvider",
        NULL::text AS "denmarkProvider",
        NULL::text AS "theLightSlug"
      FROM generate_series(1, 6) id
    ),
    "Movie"(id, name) AS (
      VALUES (9, 'first'), (2, 'second'), (3, 'third'), (4, 'elsewhere')
    ),
    "Showing"(id, "cinemaId", "movieId", "dateTime", "bookingUrl", "isListed") AS (
      VALUES
        (1, 1, 9, timestamp '2020-01-01', NULL::text, true),
        (2, 1, 9, timestamp '2020-02-01', '', true),
        (3, 1, 2, timestamp '2020-03-01', repeat('a', 14), true),
        (4, 1, 3, timestamp '2020-04-01', repeat('a', 15), true),
        (5, 2, 4, timestamp '2026-01-01', repeat('ü', 14), true),
        (6, 3, 4, timestamp '2025-12-31 23:59:59.999', repeat('ü', 15), true),
        (7, 4, 4, timestamp '2027-01-01', 'short', true),
        (8, 6, 4, timestamp '2021-01-01', 'bad', false),
        (9, 6, 4, timestamp '2021-01-01', 'bad', false),
        (10, 6, 2, timestamp '2021-01-01', 'bad', false)
    )
  `;

  test("sample bounds unique movies by first showing ID rather than movie ID", async () => {
    expect(
      await read<{ id: number; name: string }[]>(
        Prisma.sql`${fixtures()} ${queries.confidenceSampleQuery(1, 2)}`,
      ),
    ).toEqual([
      { id: 9, name: "first" },
      { id: 2, name: "second" },
    ]);
    expect(
      await read<unknown[]>(
        Prisma.sql`${fixtures()} ${queries.confidenceSampleQuery(99, 20)}`,
      ),
    ).toEqual([]);
  });

  test("latest lookup preserves empty cinemas and excludes cutoff equality/future dates", async () => {
    const rows = await read<{ id: number; latestShowing: Date | null }[]>(
      Prisma.sql`${fixtures()} ${queries.cinemasWithoutRecentShowingsQuery(new Date("2026-01-01T00:00:00Z"))}`,
    );
    expect(rows.map((row) => row.id)).toEqual([1, 3, 5, 6]);
    expect(rows[0]?.latestShowing?.toISOString()).toBe(
      "2020-04-01T00:00:00.000Z",
    );
    expect(rows.find((row) => row.id === 5)?.latestShowing).toBeNull();
  });

  test("URL counts retain history, Unicode lengths, precedence and combined cinemas", async () => {
    const rows = await read<{ provider: string; count: number }[]>(
      Prisma.sql`${fixtures()} ${queries.invalidBookingUrlsQuery}`,
    );
    expect(rows.sort((a, b) => a.provider.localeCompare(b.provider))).toEqual([
      { provider: "Comtrada", count: 3 },
      { provider: "KinoTicketsExpress", count: 1 },
      { provider: "Unknown", count: 4 },
    ]);
  });

  test("occupancy includes unlisted films and all sessions at exact cinema/time pairs", async () => {
    const slot = { cinemaId: 6, dateTime: new Date("2021-01-01T00:00:00Z") };
    const rows = await read<RepairTargetSlot[]>(Prisma.sql`
      ${fixtures()} ${queries.repairOccupancyQuery([
        slot,
        slot,
        { ...slot, cinemaId: 5 },
        { ...slot, dateTime: new Date("2021-01-01T00:00:00.001Z") },
      ])}
    `);
    expect(rows.sort((a, b) => a.movieId - b.movieId)).toEqual([
      { ...slot, movieId: 2 },
      { ...slot, movieId: 4 },
    ]);
    expect(
      await read<unknown[]>(
        Prisma.sql`${fixtures()} ${queries.repairOccupancyQuery([])}`,
      ),
    ).toEqual([]);
  });
});
