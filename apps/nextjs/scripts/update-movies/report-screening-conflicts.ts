import type { ScreeningRow } from "@waslaeuftin/scripts/update-movies/screeningConflicts";
import { db } from "@waslaeuftin/db/client";
import { createConflictReport } from "@waslaeuftin/scripts/update-movies/screeningConflicts";

// Deliberately no --apply mode. Findings are review material: neither a shared
// slot nor a shared title authorizes merging movies or withdrawing showings.
const CINEMAS_PER_QUERY = 25;
const MAX_SHOWINGS_PER_CINEMA = 5000;

const [outputPath, daysArgument = "60", limitArgument = "200", ...extra] =
  process.argv.slice(2);
const days = Number(daysArgument);
const limit = Number(limitArgument);
if (
  !outputPath ||
  extra.length ||
  !Number.isInteger(days) ||
  days < 1 ||
  days > 366 ||
  !Number.isInteger(limit) ||
  limit < 1 ||
  limit > 5000
) {
  throw new Error(
    "Usage: report-screening-conflicts.ts <report.json> [days, 1-366] [findings-per-kind, 1-5000]",
  );
}

const capturedAt = new Date();
const until = new Date(capturedAt.getTime() + days * 24 * 60 * 60 * 1000);

// One statement reads each cinema completely, so a concurrent refresh cannot
// make its old and new programme look like duplicates of each other.
const readBatch = (afterCinemaId: number) =>
  db.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    await tx.$executeRaw`SET LOCAL statement_timeout = '30s'`;
    const cinemas = await tx.cinema.findMany({
      where: { id: { gt: afterCinemaId } },
      select: { id: true },
      orderBy: { id: "asc" },
      take: CINEMAS_PER_QUERY,
    });
    const cinemaIds = cinemas.map((cinema) => cinema.id);
    // bookingUrl is never selected. The extra row only detects truncation.
    const rows = cinemaIds.length
      ? await tx.$queryRaw<ScreeningRow[]>`
          SELECT s.*, m.name AS "movieName", m."tmdbMovieId"
          FROM unnest(${cinemaIds}::int[]) AS c(id)
          CROSS JOIN LATERAL (
            SELECT id, "cinemaId", "movieId", "dateTime", "rawMovieName",
              "sourceProvider", "providerFilmId", "providerSessionId",
              coalesce("showingAdditionalData", '{}') AS "showingAdditionalData"
            FROM "Showing"
            WHERE "cinemaId" = c.id AND "isListed"
              AND "dateTime" >= ${capturedAt}::timestamp(3)
              AND "dateTime" < ${until}::timestamp(3)
            ORDER BY "dateTime", id
            LIMIT ${MAX_SHOWINGS_PER_CINEMA + 1}
          ) s
          JOIN "Movie" m ON m.id = s."movieId"
          ORDER BY s."cinemaId", s."dateTime", s.id
        `
      : [];
    return { cinemaIds, rows };
  });

try {
  const report = createConflictReport(limit);
  const truncatedCinemaIds: number[] = [];
  let cinemasScanned = 0;
  let showingsScanned = 0;
  let showingsWithoutSession = 0;
  let lastCinemaId = 0;
  for (;;) {
    const { cinemaIds, rows } = await readBatch(lastCinemaId);
    if (!cinemaIds.length) break;
    for (const cinemaId of cinemaIds) {
      const stored = rows.filter((row) => row.cinemaId === cinemaId);
      if (stored.length > MAX_SHOWINGS_PER_CINEMA)
        truncatedCinemaIds.push(cinemaId);
      const showings = stored.slice(0, MAX_SHOWINGS_PER_CINEMA);
      report.addCinema(showings);
      showingsScanned += showings.length;
      showingsWithoutSession += showings.filter(
        (row) => !row.providerSessionId,
      ).length;
    }
    cinemasScanned += cinemaIds.length;
    lastCinemaId = cinemaIds.at(-1)!;
  }
  const groups = report.result();
  const summary = {
    cinemasScanned,
    showingsScanned,
    showingsWithoutSession,
    truncatedCinemaIds,
    counts: groups.map(({ findings: _findings, ...counts }) => counts),
  };
  await Bun.write(
    outputPath,
    JSON.stringify(
      {
        mode: "read-only-report",
        capturedAt,
        until,
        scope:
          "Upcoming listed showings, compared only within one cinema; a finding is a prompt for review, never a merge instruction",
        findingsPerKindLimit: limit,
        summary,
        groups,
      },
      null,
      2,
    ),
  );
  console.info(JSON.stringify(summary, null, 2));
} finally {
  await db.$disconnect();
}
