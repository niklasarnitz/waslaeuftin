// bun apps/nextjs/scripts/create-danish-cinemas.ts [provider] [--apply]
// A dry run reads public programmes only. The normal updater imports showings.
import {
  createDanishClient,
  danishProviders,
  isDanishProvider,
} from "@waslaeuftin/cinema-providers/server";

import { denmarkDirectory } from "./denmark-directory";

const args = process.argv.slice(2);
const requested = args.filter((arg) => arg !== "--apply");
if (
  requested.length > 1 ||
  (requested.length && !isDanishProvider(requested[0]))
)
  throw new Error(`Expected [${danishProviders.join("|")}] [--apply]`);

const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/å/g, "aa")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/_$/, "");
const plan = danishProviders
  .filter((p) => !requested.length || requested[0] === p)
  .flatMap((denmarkProvider) =>
    denmarkDirectory[denmarkProvider].map(
      ([denmarkCinemaId, name, city, latitude, longitude]) => ({
        denmarkProvider,
        denmarkCinemaId,
        name,
        city,
        latitude,
        longitude,
        slug: slugify(name),
      }),
    ),
  );

const fetchProgramme = createDanishClient();
let sessions = 0;
for (const [
  index,
  { denmarkProvider, denmarkCinemaId, name },
] of plan.entries()) {
  const id = index + 1;
  const catalog = await fetchProgramme(denmarkProvider, id, denmarkCinemaId);
  if (
    !catalog.movies.length ||
    !catalog.showings.length ||
    catalog.provider !== denmarkProvider ||
    catalog.showings.some(
      (s) =>
        s.cinemaId !== id ||
        s.provider !== denmarkProvider ||
        !s.providerSessionId ||
        !Number.isFinite(s.dateTime.getTime()),
    )
  )
    throw new Error(`Invalid programme for ${name}`);
  sessions += catalog.showings.length;
  console.info(denmarkProvider, denmarkCinemaId, name, catalog.showings.length);
}
console.info(`Validated ${plan.length} venues, ${sessions} showings`);

if (args.includes("--apply")) {
  const { db } = await import("@waslaeuftin/db/client");
  try {
    await db.$transaction(
      async (tx) => {
        // Serialize the idle check and registration with providerUpdateRunner.
        await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(1464617294, 1)`;
        if (
          await tx.providerUpdateRun.count({
            where: { status: { in: ["QUEUED", "RUNNING"] } },
          })
        )
          throw new Error(
            "Wait for provider updates to finish before onboarding",
          );
        for (const { city: name, ...entry } of plan) {
          const city = await tx.city.upsert({
            where: { name },
            create: { name, slug: slugify(name), country: "DENMARK" },
            update: {},
          });
          if (city.country !== "DENMARK")
            throw new Error(`Conflicting country for ${name}`);
          const matches = await tx.cinema.findMany({
            where: {
              OR: [
                {
                  denmarkProvider: entry.denmarkProvider,
                  denmarkCinemaId: entry.denmarkCinemaId,
                },
                {
                  cityId: city.id,
                  OR: [
                    { slug: entry.slug },
                    { name: { equals: entry.name, mode: "insensitive" } },
                  ],
                },
              ],
            },
          });
          const existing = matches[0];
          if (!existing)
            await tx.cinema.create({
              data: { ...entry, cityId: city.id, country: "DENMARK" },
            });
          else if (
            matches.length !== 1 ||
            existing.country !== "DENMARK" ||
            existing.cityId !== city.id ||
            existing.denmarkProvider !== entry.denmarkProvider ||
            existing.denmarkCinemaId !== entry.denmarkCinemaId
          )
            throw new Error(`Conflicting mapping for ${entry.name}`);
        }
      },
      { timeout: 60_000 },
    );
    console.info(`Registered or confirmed ${plan.length} Danish cinemas`);
  } finally {
    await db.$disconnect();
  }
} else console.info("Dry run only. No database connection or writes.");
