// Standalone Bun CLI. Only --preview-local and --apply access a database.
import { readFile } from "node:fs/promises";

import type { Cinema } from "@waslaeuftin/db";

import type { UkVenue } from "./england-directory";
import {
  englandVenues,
  ukProviderFields,
  verifyEnglandDirectory,
} from "./england-directory";
import {
  candidateVenue,
  discoverEngland,
  supplementCandidateCoordinates,
} from "./england-discovery";
import {
  assertEnglandReview,
  assertLocalEnglandDatabase,
  englandReview,
  planEnglandVenue,
  selectEnglandVenues,
} from "./england-onboarding";

const usage = `Usage (from apps/nextjs):
  bun scripts/england.ts --wales [--provider PROVIDER] [--venue ID] [--live] [--validate-programme]
  bun scripts/england.ts --discover [--provider PROVIDER]
  bun scripts/england.ts --candidate --provider PROVIDER --venue ID [--validate-programme]
  bun scripts/england.ts [--provider MyVue|Everyman|Showcase|Picturehouse|TheLight] [--venue ID] [--live] [--validate-programme]
  bun scripts/england.ts --provider PROVIDER --venue ID --apply --review reviewed.json --snapshot before.json --confirm-local-db

Default: print a reviewable JSON venue/city plan; no network, DB or writes.
--wales: select reviewed Welsh venues instead of English pilots. Repeat on apply.
--discover: full live directories, address/postcode country checks; counts distinguish reviewed pilots, English candidates and unresolved locations.
--candidate: fetch a non-pilot from its live directory for an explicit review; repeat this flag on apply (the source is fetched again, not trusted from a file).
--osm-node ID: with --candidate, verify an explicitly selected OSM cinema node when the directory omits a venue geotag.
--live: check public directory IDs, addresses and coordinate sources.
--preview-local: compare proposals with a disposable local DB without writing.
--validate-programme: also fetch and validate a nonempty native programme (no DB).
Apply: one explicit provider/venue, matching reviewed plan, live directory and
programme validation, exclusive durable snapshot, then serializable registration.
Only a disposable loopback PostgreSQL DB is allowed; never point at a tunnel.
Registration opts that venue into the ordinary updater. No showings are written,
no existing mappings/geotags are changed, and no importer/deployment is started.
`;

export function parseEnglandArgs(args: readonly string[]) {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const valueNames = [
    "--provider",
    "--venue",
    "--review",
    "--snapshot",
    "--osm-node",
  ];
  const flagNames = [
    "--wales",
    "--discover",
    "--candidate",
    "--preview-local",
    "--apply",
    "--live",
    "--validate-programme",
    "--confirm-local-db",
    "--help",
  ];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!arg || flags.has(arg) || values.has(arg))
      throw new Error("Duplicate or missing CLI argument");
    if (valueNames.includes(arg)) {
      const value = args[++index];
      if (!value || value.startsWith("--"))
        throw new Error(`Missing value for ${arg}`);
      values.set(arg, value);
    } else if (flagNames.includes(arg)) {
      flags.add(arg);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  if (
    flags.has("--apply") &&
    (!values.has("--provider") ||
      !values.has("--venue") ||
      !values.has("--review") ||
      !values.has("--snapshot") ||
      !flags.has("--confirm-local-db"))
  )
    throw new Error(
      "Apply requires provider, venue, review, snapshot and local confirmation",
    );
  if (
    !flags.has("--apply") &&
    (values.has("--review") ||
      values.has("--snapshot") ||
      flags.has("--confirm-local-db"))
  )
    throw new Error(
      "Review/snapshot/local confirmation are apply-only arguments",
    );
  if (values.has("--osm-node") && !flags.has("--candidate"))
    throw new Error("--osm-node requires --candidate");
  if (
    flags.has("--wales") &&
    (flags.has("--discover") || flags.has("--candidate"))
  )
    throw new Error("Welsh registration requires a reviewed directory entry");
  return { flags, values };
}

async function validateProgramme(venue: UkVenue) {
  const {
    fetchNativeCinema,
    nativeCinemaSourceKey,
    nativeProviderNames,
    noNativeCinemaProvider,
  } = await import("@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders");
  const provider = nativeProviderNames.find((name) => name === venue.provider);
  if (!provider)
    throw new Error(
      `Native provider integration not installed: ${venue.provider}`,
    );
  // This synthetic record is used ONLY for a public programme probe. It is never
  // saved and its synthetic ID is never used to persist movies or showings.
  const cinema = {
    ...noNativeCinemaProvider,
    id: 1,
    name: venue.name,
    slug: venue.slug,
    country: venue.country,
    latitude: venue.latitude,
    longitude: venue.longitude,
    [ukProviderFields[venue.provider]]: venue.nativeId,
  } as Cinema;
  const catalog = await fetchNativeCinema(provider, cinema);
  if (
    catalog.provider !== provider ||
    !catalog.movies.length ||
    !catalog.showings.length ||
    catalog.failedCinemaIds?.length ||
    catalog.cinemaSourceKeys?.[cinema.id] !== nativeCinemaSourceKey(cinema)
  )
    throw new Error(`Invalid/empty programme: ${venue.name}`);
  const sessions = new Set<string>();
  for (const showing of catalog.showings) {
    if (
      showing.cinemaId !== cinema.id ||
      showing.provider !== provider ||
      !showing.providerSessionId ||
      sessions.has(showing.providerSessionId) ||
      !Number.isFinite(new Date(showing.dateTime).getTime()) ||
      !showing.bookingUrl ||
      new URL(showing.bookingUrl).protocol !== "https:"
    )
      throw new Error(`Invalid/duplicate programme session: ${venue.name}`);
    sessions.add(showing.providerSessionId);
  }
  console.error(
    JSON.stringify({
      provider,
      nativeId: venue.nativeId,
      movies: catalog.movies.length,
      sessions: sessions.size,
      sample: catalog.showings.slice(0, 2).map((showing) => ({
        title: showing.movieName,
        start: showing.dateTime,
        bookingUrl: showing.bookingUrl,
      })),
    }),
  );
}

export async function runEngland(args: string[]) {
  const { flags, values } = parseEnglandArgs(args);
  if (flags.has("--help")) {
    console.info(usage);
    return;
  }
  if (
    flags.has("--preview-local") &&
    (flags.has("--apply") || flags.has("--discover"))
  )
    throw new Error(
      "Preview requires selected proposals, without apply or discovery",
    );
  if (flags.has("--apply") || flags.has("--preview-local")) {
    if (process.env.NODE_ENV === "production")
      throw new Error("England onboarding refuses NODE_ENV=production");
    assertLocalEnglandDatabase(process.env.DATABASE_URL);
  }
  if (flags.has("--discover")) {
    if (
      flags.has("--apply") ||
      flags.has("--candidate") ||
      values.has("--venue")
    )
      throw new Error("Discovery cannot apply or select a single venue");
    const result = await discoverEngland(values.get("--provider"));
    console.info(JSON.stringify(result, null, 2));
    console.error(
      "DRY RUN: full discovery only; no DB connection/writes. Counts:",
      JSON.stringify(result.counts),
    );
    return;
  }
  let venues: readonly UkVenue[];
  if (flags.has("--candidate")) {
    const provider = values.get("--provider");
    const nativeId = values.get("--venue");
    if (!provider || !nativeId)
      throw new Error("Candidate review requires provider and venue");
    const result = await discoverEngland(provider, nativeId);
    const matches = result.candidates.filter(
      (entry) => entry.nativeId === nativeId,
    );
    if (matches.length !== 1 || !matches[0])
      throw new Error("Missing/ambiguous English candidate");
    const osmNode = values.get("--osm-node");
    const entry = osmNode
      ? await supplementCandidateCoordinates(matches[0], osmNode)
      : matches[0];
    venues = [candidateVenue(entry)];
  } else
    venues = selectEnglandVenues(
      values.get("--provider"),
      values.get("--venue"),
      flags.has("--wales"),
    );
  if (flags.has("--apply")) {
    const reviewPath = values.get("--review");
    if (!reviewPath) throw new Error("Missing review");
    assertEnglandReview(
      venues,
      JSON.parse(await readFile(reviewPath, "utf8")),
      venues,
    );
  }
  for (const venue of venues) {
    if (
      (!flags.has("--candidate") ||
        englandVenues.some(
          (pilot) =>
            pilot.provider === venue.provider &&
            pilot.nativeId === venue.nativeId,
        )) &&
      (flags.has("--live") || flags.has("--apply"))
    ) {
      await verifyEnglandDirectory(venue);
      console.error(
        `Verified ${venue.nation} venue directory/address/geotag: ${venue.name}`,
      );
    }
    if (flags.has("--validate-programme") || flags.has("--apply"))
      await validateProgramme(venue);
  }
  if (flags.has("--preview-local")) {
    const { db } = await import("@waslaeuftin/db/client");
    try {
      const { noNativeCinemaProvider } =
        await import("@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders");
      const [cities, cinemas] = await db.$transaction([
        db.city.findMany(),
        db.cinema.findMany(),
      ]);
      const plans = venues.map((venue) => {
        try {
          const plan = planEnglandVenue(
            venue,
            cities,
            cinemas,
            Object.keys(noNativeCinemaProvider),
            venues,
          );
          return {
            venue,
            action: plan.action,
            cinemaId: plan.existing?.id,
            cityId: plan.city?.id,
          };
        } catch (error) {
          return {
            venue,
            action: "review",
            reason: error instanceof Error ? error.message : "Ambiguous venue",
          };
        }
      });
      console.info(JSON.stringify(plans, null, 2));
    } finally {
      await db.$disconnect();
    }
    return;
  }
  if (!flags.has("--apply")) {
    console.info(JSON.stringify(englandReview(venues, venues), null, 2));
    console.error(
      "DRY RUN: no DB connection/writes. Existing DB matches are not assessed. Review new city names/slugs (city centroids deliberately null), venue addresses and coordinates before apply.",
    );
    return;
  }
  const venue = venues[0];
  const snapshot = values.get("--snapshot");
  if (venues.length !== 1 || !venue || !snapshot)
    throw new Error("Apply selects exactly one approved venue");
  const { applyEnglandVenue } = await import("./england-apply");
  await applyEnglandVenue(venue, snapshot, venues);
}

if (import.meta.main) {
  try {
    await runEngland(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
