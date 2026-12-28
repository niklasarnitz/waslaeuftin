import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import {
  assertLocalEnglandDatabase,
  directProviderFields,
} from "./england-onboarding";
import {
  addressSource,
  validateIrelandLocations,
} from "./ireland-location-evidence";
import { irelandVenues } from "./ireland-venues";

const slug = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

export function irelandPlan(provider?: string, venue?: string) {
  if (venue && !provider) throw new Error("--venue requires --provider");
  const entries = irelandVenues.filter(
    (v) => (!provider || provider === v.provider) && (!venue || venue === v.id),
  );
  if (!entries.length) throw new Error("Unknown Irish provider or venue");
  return entries.map((v) => ({
    ...v,
    addressSource: addressSource(v),
    slug: slug(v.name),
    citySlug: slug(v.city),
    country: "IRELAND" as const,
    mapping:
      v.provider === "MyVue"
        ? { myVueCinemaId: v.id }
        : { irelandProvider: v.provider, irelandCinemaId: v.id },
  }));
}

export async function runIreland(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      provider: { type: "string" },
      venue: { type: "string" },
      "validate-programme": { type: "boolean" },
      apply: { type: "boolean" },
      review: { type: "string" },
      snapshot: { type: "string" },
      "confirm-local-db": { type: "boolean" },
    },
  });
  const plan = irelandPlan(values.provider, values.venue);
  const { snapshot, review } = values;
  if (values.apply) {
    if (
      !values.provider ||
      !snapshot ||
      !review ||
      !values["confirm-local-db"] ||
      process.env.NODE_ENV === "production"
    )
      throw new Error(
        "Apply requires --provider, --review, --snapshot and --confirm-local-db outside production",
      );
    assertLocalEnglandDatabase(process.env.DATABASE_URL);
    if (
      JSON.stringify(JSON.parse(await readFile(review, "utf8"))) !==
      JSON.stringify(plan)
    )
      throw new Error("Review differs from the selected Irish venues");
  }
  if (values.apply || values["validate-programme"]) {
    await validateIrelandLocations(plan);
    console.error(`Verified ${plan.length} Irish locations`);
    const { fetchIrelandProgramme } =
      await import("@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders");
    const failed: string[] = [];
    for (const venue of plan) {
      try {
        const result = await fetchIrelandProgramme(venue.provider, 1, venue.id);
        if (
          result.provider !== venue.provider ||
          !result.showings.some((s) => s.dateTime > new Date()) ||
          result.showings.some(
            (s) =>
              s.provider !== venue.provider ||
              s.cinemaId !== 1 ||
              !s.providerSessionId ||
              !s.movieName.trim() ||
              !Number.isFinite(s.dateTime.getTime()),
          )
        )
          throw new Error("No valid upcoming programme");
        console.error(`${venue.name}: ${result.showings.length} sessions`);
      } catch (error) {
        failed.push(venue.name);
        console.error(
          venue.name,
          error instanceof Error ? error.message : "Programme failed",
        );
      }
    }
    if (failed.length) throw new Error(`Cannot register: ${failed.join(", ")}`);
  }
  if (!values.apply || !snapshot) {
    console.info(JSON.stringify(plan, null, 2));
    return;
  }

  const { db } = await import("@waslaeuftin/db/client");
  try {
    const created = await db.$transaction(
      async (tx) => {
        if (
          await tx.providerUpdateRun.count({
            where: { status: { in: ["QUEUED", "RUNNING"] } },
          })
        )
          throw new Error("Wait for provider updates to finish");
        const cities = await tx.city.findMany();
        const cinemas = await tx.cinema.findMany();
        await writeFile(snapshot, JSON.stringify({ plan, cities, cinemas }), {
          flag: "wx",
          mode: 0o600,
          flush: true,
        });
        const added: number[] = [];
        for (const v of plan) {
          const cityMatches = cities.filter(
            (c) => slug(c.name) === v.citySlug || c.slug === v.citySlug,
          );
          let city = cityMatches[0];
          if (
            cityMatches.length > 1 ||
            (city &&
              (city.country !== v.country ||
                city.name !== v.city ||
                city.slug !== v.citySlug))
          )
            throw new Error(`Conflicting city: ${v.city}`);
          if (!city) {
            city = await tx.city.create({
              data: { name: v.city, slug: v.citySlug, country: v.country },
            });
            cities.push(city);
          }
          const sameMapping = (c: (typeof cinemas)[number]) =>
            v.provider === "MyVue"
              ? c.myVueCinemaId === v.id
              : c.irelandProvider === v.provider && c.irelandCinemaId === v.id;
          const matches = cinemas.filter(
            (c) =>
              sameMapping(c) ||
              (c.cityId === city.id &&
                (c.slug === v.slug || slug(c.name) === v.slug)) ||
              (c.latitude != null &&
                c.longitude != null &&
                Math.abs(c.latitude - v.latitude) < 0.0005 &&
                Math.abs(c.longitude - v.longitude) < 0.0005),
          );
          const existing = matches[0];
          if (existing) {
            if (
              matches.length !== 1 ||
              !sameMapping(existing) ||
              directProviderFields.some(
                (key) => existing[key] != null && existing[key] !== false,
              ) ||
              existing.country !== v.country ||
              existing.cityId !== city.id ||
              existing.latitude !== v.latitude ||
              existing.longitude !== v.longitude ||
              existing.slug !== v.slug ||
              existing.name !== v.name
            )
              throw new Error(`Conflicting cinema: ${v.name}`);
            continue;
          }
          const cinema = await tx.cinema.create({
            data: {
              name: v.name,
              slug: v.slug,
              cityId: city.id,
              country: v.country,
              latitude: v.latitude,
              longitude: v.longitude,
              ...v.mapping,
            },
          });
          cinemas.push(cinema);
          added.push(cinema.id);
        }
        return added;
      },
      { isolationLevel: "Serializable", timeout: 60_000 },
    );
    console.info(JSON.stringify({ created, snapshot }));
  } finally {
    await db.$disconnect();
  }
}

if (import.meta.main) await runIreland(process.argv.slice(2));
