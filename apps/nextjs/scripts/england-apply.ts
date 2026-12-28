// Imported only after explicit local apply consent and all public validations.
import { open } from "node:fs/promises";

import type { EnglandVenue } from "./england-directory";
import {
  assertLocalEnglandDatabase,
  planEnglandVenue,
} from "./england-onboarding";

export async function applyEnglandVenue(
  venue: EnglandVenue,
  snapshot: string,
  approvedVenues?: readonly EnglandVenue[],
) {
  assertLocalEnglandDatabase(process.env.DATABASE_URL);
  if (process.env.NODE_ENV === "production")
    throw new Error("Production writes are prohibited");
  const { db } = await import("@waslaeuftin/db/client");
  try {
    const { noNativeCinemaProvider } =
      await import("@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders");
    const result = await db.$transaction(
      async (tx) => {
        if (
          await tx.providerUpdateRun.count({
            where: { status: { in: ["QUEUED", "RUNNING"] } },
          })
        )
          throw new Error("Wait for all provider updates to finish");
        // Read globally: provider IDs are not DB-unique and a city name/slug can
        // collide across countries. Never upsert a guessed match.
        const cities = await tx.city.findMany({ orderBy: { id: "asc" } });
        const cinemas = await tx.cinema.findMany({ orderBy: { id: "asc" } });
        const plan = planEnglandVenue(
          venue,
          cities,
          cinemas,
          Object.keys(noNativeCinemaProvider),
          approvedVenues,
        );
        const showings = plan.existing
          ? await tx.showing.findMany({ where: { cinemaId: plan.existing.id } })
          : [];
        // A failed snapshot aborts before the FIRST DB write. Never overwrite
        // a previous rollback file. fsync before committing any registration.
        const file = await open(snapshot, "wx", 0o600);
        try {
          await file.writeFile(
            JSON.stringify(
              {
                version: 1,
                capturedAt: new Date(),
                venue,
                plan,
                cities,
                cinemas,
                showings,
              },
              null,
              2,
            ),
          );
          await file.sync();
        } finally {
          await file.close();
        }
        if (plan.existing)
          return { action: "unchanged", cinemaId: plan.existing.id };
        const city = plan.city ?? (await tx.city.create({ data: venue.city }));
        const cinema = await tx.cinema.create({
          data: {
            name: venue.name,
            slug: venue.slug,
            country: venue.country,
            cityId: city.id,
            latitude: venue.latitude,
            longitude: venue.longitude,
            [plan.field]: venue.nativeId,
          },
        });
        return { action: "created", cinemaId: cinema.id };
      },
      { isolationLevel: "Serializable", timeout: 60_000 },
    );
    console.info(JSON.stringify({ ...result, snapshot }));
    console.error(
      "Registration only. The selected venue is now opted into normal provider updates; no importer or deployment was started.",
    );
  } finally {
    await db.$disconnect();
  }
}
