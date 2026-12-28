import type { EnglandProvider, EnglandVenue } from "./england-directory";
import { englandProviderFields, englandVenues } from "./england-directory";

export interface ExistingEnglandCity {
  id: number;
  name: string;
  slug: string;
  country: string;
}
export interface ExistingEnglandCinema {
  id: number;
  name: string;
  slug: string;
  cityId: number;
  country: string;
  latitude: number | null;
  longitude: number | null;
  [field: string]: unknown;
}

export function selectEnglandVenues(provider?: string, nativeId?: string) {
  if (provider && !Object.hasOwn(englandProviderFields, provider))
    throw new Error(`Unknown England provider: ${provider}`);
  if (nativeId && !provider) throw new Error("--venue requires --provider");
  const entries = englandVenues.filter(
    (venue) =>
      (!provider || venue.provider === provider) &&
      (!nativeId || venue.nativeId === nativeId),
  );
  if (!entries.length) throw new Error("No approved English venue matches");
  return entries;
}

export function englandReview(
  venues: readonly EnglandVenue[],
  approvedVenues: readonly EnglandVenue[] = englandVenues,
) {
  for (const venue of venues) {
    // Membership comes from checked-in pilots or fresh, geographically verified
    // directory candidates, never from a user-edited review manifest or GBP.
    if (
      !approvedVenues.some(
        (approved) => JSON.stringify(approved) === JSON.stringify(venue),
      ) ||
      venue.nation !== "England" ||
      venue.country !== "UNITED_KINGDOM" ||
      !Number.isFinite(venue.latitude) ||
      !Number.isFinite(venue.longitude)
    )
      throw new Error("Venue is not in the reviewed English allowlist");
  }
  return {
    version: 1,
    scope:
      "Selected English venues for operator review; not automatic approval",
    venues,
  };
}

export function assertEnglandReview(
  venues: readonly EnglandVenue[],
  reviewed: unknown,
  approvedVenues: readonly EnglandVenue[] = englandVenues,
) {
  if (
    JSON.stringify(reviewed) !==
    JSON.stringify(englandReview(venues, approvedVenues))
  )
    throw new Error("Review differs from the selected verified venue plan");
}

export function assertLocalEnglandDatabase(url: string | undefined) {
  if (!url)
    throw new Error("Set DATABASE_URL explicitly to a disposable local DB");
  const parsed = new URL(url);
  if (
    !["postgresql:", "postgres:"].includes(parsed.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    parsed.searchParams.has("host") ||
    parsed.searchParams.has("hostaddr")
  )
    throw new Error(
      "England onboarding refuses non-local/shared database URLs",
    );
}

const directProviderFields = [
  "cinemaxxVueCinemasMetadataId",
  "cineStarCinemaId",
  "cineStarCinemaNumber",
  "cineplexCinemaId",
  "cinfinityCinemaId",
  "cineplexxAtCinemaId",
  "isKinoTicketsExpress",
  "premiumKinoSubdomain",
  "comtradaCineOrderMetadataId",
  "kinoHeldCinemasMetadataId",
  "yorckCinemaSlug",
  "uciCinemaSlug",
];

const sameName = (left: string, right: string) =>
  left.normalize("NFKC").trim().toLowerCase() ===
  right.normalize("NFKC").trim().toLowerCase();

export function planEnglandVenue(
  venue: EnglandVenue,
  cities: readonly ExistingEnglandCity[],
  cinemas: readonly ExistingEnglandCinema[],
  nativeFields: readonly string[],
  approvedVenues: readonly EnglandVenue[] = englandVenues,
) {
  englandReview([venue], approvedVenues);
  const cityMatches = cities.filter(
    (entry) =>
      sameName(entry.name, venue.city.name) ||
      sameName(entry.slug, venue.city.slug),
  );
  const city = cityMatches[0];
  if (
    cityMatches.length > 1 ||
    (city &&
      (city.country !== "UNITED_KINGDOM" ||
        city.name !== venue.city.name ||
        city.slug !== venue.city.slug))
  )
    throw new Error(`Ambiguous/conflicting city: ${venue.city.name}`);
  const field = englandProviderFields[venue.provider];
  const matches = cinemas.filter(
    (entry) =>
      entry[field] === venue.nativeId ||
      (entry.cityId === city?.id &&
        (sameName(entry.name, venue.name) ||
          sameName(entry.slug, venue.slug))) ||
      // A differently named cinema at the same geotag needs human inspection.
      (entry.latitude != null &&
        entry.longitude != null &&
        Math.abs(entry.latitude - venue.latitude) < 0.0005 &&
        Math.abs(entry.longitude - venue.longitude) < 0.0005),
  );
  const existing = matches[0];
  if (
    matches.length > 1 ||
    (existing &&
      (!city ||
        existing.cityId !== city.id ||
        existing.country !== "UNITED_KINGDOM" ||
        existing[field] !== venue.nativeId ||
        !sameName(existing.name, venue.name) ||
        existing.slug !== venue.slug ||
        existing.latitude !== venue.latitude ||
        existing.longitude !== venue.longitude ||
        [...nativeFields, ...directProviderFields].some(
          (key) =>
            key !== field && existing[key] != null && existing[key] !== false,
        )))
  )
    throw new Error(`Conflicting cinema: ${venue.name}; review manually`);
  return {
    provider: venue.provider as EnglandProvider,
    field,
    city,
    existing,
    action: existing ? ("unchanged" as const) : ("create" as const),
  };
}
