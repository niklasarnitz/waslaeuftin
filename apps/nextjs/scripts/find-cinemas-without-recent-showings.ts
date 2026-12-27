import type { CinemaWithoutRecentShowings } from "@waslaeuftin/scripts/audit-queries";
import { db } from "@waslaeuftin/db/client";
import { cinemasWithoutRecentShowingsQuery } from "@waslaeuftin/scripts/audit-queries";

const LOOKBACK_MONTHS = 2;

const args = new Set(process.argv.slice(2));
const shouldDeleteNeverShown = args.has("--delete-never-shown");

const cutoffDate = new Date();
cutoffDate.setMonth(cutoffDate.getMonth() - LOOKBACK_MONTHS);

const cinemas = await db.$queryRaw<CinemaWithoutRecentShowings[]>(
  cinemasWithoutRecentShowingsQuery(cutoffDate),
);

console.log(
  `Cinemas without showings newer than ${cutoffDate.toISOString()} (lookback: ${LOOKBACK_MONTHS} months): ${cinemas.length}`,
);

for (const cinema of cinemas) {
  const latestShowingLabel = cinema.latestShowing?.toISOString() ?? "none";

  console.log(
    `[${cinema.id}] ${cinema.name} (${cinema.cityName}) slug=${cinema.slug} latestShowing=${latestShowingLabel}`,
  );
}

const neverShownCinemas = cinemas.filter(
  (cinema) => cinema.latestShowing === null,
);

console.log(`\nNever had any showings: ${neverShownCinemas.length}`);

if (shouldDeleteNeverShown) {
  if (neverShownCinemas.length === 0) {
    console.log("Nothing to delete.");
  } else {
    const cinemaIdsToDelete = neverShownCinemas.map((cinema) => cinema.id);

    const deleteResult = await db.cinema.deleteMany({
      where: {
        id: {
          in: cinemaIdsToDelete,
        },
        // A showing may have arrived since the audit query.
        showings: { none: {} },
      },
    });

    console.log(
      `Deleted cinemas that never had showings: ${deleteResult.count}/${cinemaIdsToDelete.length}`,
    );
  }
} else if (neverShownCinemas.length > 0) {
  console.log("Use --delete-never-shown to delete these cinemas.");
}

await db.$disconnect();
