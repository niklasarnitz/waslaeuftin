// Deliberately small, reviewed English allowlist, not the chains' entire estate.
// Verified 2026-12-28 against the public sources below. Currency is not evidence
// of jurisdiction. Never add directory candidates without an English address.
// OSM coordinates: © OpenStreetMap contributors (ODbL),
// https://www.openstreetmap.org/copyright
export const englandProviderFields = {
  MyVue: "myVueCinemaId",
  Everyman: "everymanCinemaId",
  Showcase: "showcaseCinemaId",
  Picturehouse: "picturehouseCinemaId",
  TheLight: "theLightSlug",
} as const;

export type EnglandProvider = keyof typeof englandProviderFields;
export const ukProviderFields = {
  ...englandProviderFields,
  OdeonUK: "odeonCinemaId",
  CineworldUK: "cineworldCinemaId",
  Merlin: "merlinSlug",
  Picturedrome: "picturedromeSlug",
  Reel: "reelSlug",
  WelshIndependent: "welshIndependentSlug",
} as const;
export type WalesVenue = Omit<EnglandVenue, "provider" | "nation"> & {
  nation: "Wales";
  provider: keyof typeof ukProviderFields;
  addressSource?: string;
};
export type UkVenue = EnglandVenue | WalesVenue;

export interface EnglandVenue {
  provider: EnglandProvider;
  nativeId: string;
  name: string;
  slug: string;
  country: "UNITED_KINGDOM";
  nation: "England";
  address: string;
  postcode: string;
  latitude: number;
  longitude: number;
  city: {
    name: string;
    slug: string;
    country: "UNITED_KINGDOM";
    // No invented city centroids: existing city geotags are never changed.
    latitude: number | null;
    longitude: number | null;
  };
  url: string;
  coordinateSource: string;
}

const city = (name: string) => ({
  name,
  slug: name.toLowerCase(),
  country: "UNITED_KINGDOM" as const,
  latitude: null,
  longitude: null,
});

export const englandVenues: readonly EnglandVenue[] = [
  {
    provider: "MyVue",
    nativeId: "10051",
    name: "Vue Accrington",
    slug: "vue_accrington",
    country: "UNITED_KINGDOM",
    nation: "England",
    address: "The Viaduct, Hyndburn Road, Accrington, England",
    postcode: "BB5 1QF",
    latitude: 53.754874975913864,
    longitude: -2.369161692538972,
    city: city("Accrington"),
    url: "https://www.myvue.com/cinema/accrington/whats-on",
    coordinateSource: "https://www.myvue.com/cinema/accrington/whats-on",
  },
  {
    provider: "MyVue",
    nativeId: "10030",
    name: "Vue London West End (Leicester Square)",
    slug: "vue_london_leicester_square",
    country: "UNITED_KINGDOM",
    nation: "England",
    address: "3 Cranbourn Street, Leicester Square, London, England",
    postcode: "WC2H 7AL",
    latitude: 51.511193227784574,
    longitude: -0.1294023574088401,
    city: city("London"),
    url: "https://www.myvue.com/cinema/leicester-square/whats-on",
    coordinateSource: "https://www.myvue.com/cinema/leicester-square/whats-on",
  },
  {
    provider: "Everyman",
    nativeId: "G02AM",
    name: "Everyman Cambridge",
    slug: "everyman_cambridge",
    country: "UNITED_KINGDOM",
    nation: "England",
    address: "Unit 42, Grand Arcade, Cambridge, England",
    postcode: "CB2 3BJ",
    latitude: 52.204,
    longitude: 0.1218,
    city: city("Cambridge"),
    url: "https://www.everymancinema.com/venues-list/g02am-everyman-cambridge/",
    coordinateSource:
      "https://www.everymancinema.com/venues-list/g02am-everyman-cambridge/",
  },
  {
    provider: "Showcase",
    nativeId: "X06JO",
    name: "Showcase Cinema de Lux Peterborough",
    slug: "showcase_cinema_de_lux_peterborough",
    country: "UNITED_KINGDOM",
    nation: "England",
    address: "Mallory Road, Boon Gate, Peterborough, England",
    postcode: "PE1 5AU",
    latitude: 52.5745,
    longitude: -0.2237,
    city: city("Peterborough"),
    url: "https://www.showcasecinemas.co.uk/cinemas/x06jo-showcase-cinema-de-lux-peterborough/",
    coordinateSource:
      "https://www.showcasecinemas.co.uk/cinemas/x06jo-showcase-cinema-de-lux-peterborough/",
  },
  {
    provider: "Picturehouse",
    nativeId: "002",
    name: "Arts Picturehouse Cambridge",
    slug: "arts_picturehouse_cambridge",
    country: "UNITED_KINGDOM",
    nation: "England",
    address: "38-39 Saint Andrew's Street, Cambridge, England",
    postcode: "CB2 3AR",
    latitude: 52.2028779,
    longitude: 0.1234954,
    city: city("Cambridge"),
    url: "https://www.picturehouses.com/cinema/arts-picturehouse-cambridge",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/20922159.json",
  },
  {
    provider: "TheLight",
    nativeId: "cambridge",
    name: "The Light Cambridge",
    slug: "the_light_cambridge",
    country: "UNITED_KINGDOM",
    nation: "England",
    address: "Cambridge Leisure Park, Clifton Way, Cambridge, England",
    postcode: "CB1 7DY",
    latitude: 52.1905042,
    longitude: 0.1371418,
    city: city("Cambridge"),
    url: "https://cambridge.thelight.co.uk/cinema/guide",
    coordinateSource:
      "https://www.openstreetmap.org/api/0.6/node/24672063.json",
  },
];

// These parsers intentionally reject unknown shapes, missing IDs and duplicate
// matches. A directory entry alone is not an approved venue/geographic match.
export function parseVueDirectory(value: unknown) {
  if (!value || typeof value !== "object" || !("result" in value))
    throw new Error("Unrecognised Vue directory");
  if (!Array.isArray(value.result)) throw new Error("Invalid Vue groups");
  return value.result.flatMap((group: unknown) => {
    if (
      !group ||
      typeof group !== "object" ||
      !("cinemas" in group) ||
      !Array.isArray(group.cinemas)
    )
      throw new Error("Invalid Vue cinema group");
    return group.cinemas.map((entry: unknown) => {
      if (
        !entry ||
        typeof entry !== "object" ||
        !("cinemaId" in entry) ||
        typeof entry.cinemaId !== "string" ||
        !("whatsOnUrl" in entry) ||
        typeof entry.whatsOnUrl !== "string"
      )
        throw new Error("Invalid Vue directory entry");
      return { nativeId: entry.cinemaId, url: entry.whatsOnUrl };
    });
  });
}

export function parseWebediaDirectory(value: unknown) {
  // Read only the venue directory's own childPages, never arbitrary menu links.
  const result = value as {
    result?: {
      data?: {
        page?: {
          childPages?: {
            slug?: string;
            relatedEntity?: { __typename?: string; id?: string } | null;
          }[];
        };
      };
    };
  } | null;
  const entries = result?.result?.data?.page?.childPages;
  if (!Array.isArray(entries)) throw new Error("Invalid Webedia directory");
  return entries.flatMap((entry) => {
    if (entry.relatedEntity == null) return []; // e.g. an announced venue
    if (
      entry.relatedEntity.__typename !== "Theater" ||
      typeof entry.relatedEntity.id !== "string" ||
      typeof entry.slug !== "string"
    )
      throw new Error("Invalid Webedia venue");
    return [{ nativeId: entry.relatedEntity.id, slug: entry.slug }];
  });
}

export async function verifyEnglandDirectory(
  venue: UkVenue,
  getText: (url: string) => Promise<string> = async (url) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok)
      throw new Error(`Directory HTTP ${response.status}: ${url}`);
    return response.text();
  },
) {
  if (venue.nation === "Wales") {
    const postcode = venue.postcode.replaceAll(" ", "");
    const data = JSON.parse(
      await getText(`https://api.postcodes.io/postcodes/${postcode}`),
    ) as { result?: { country?: string; postcode?: string } };
    if (
      data.result?.country !== "Wales" ||
      data.result.postcode !== venue.postcode
    )
      throw new Error(`Not a verified Welsh postcode: ${venue.name}`);
  }
  if (venue.provider === "MyVue") {
    const entries = parseVueDirectory(
      JSON.parse(
        await getText(
          "https://www.myvue.com/api/microservice/showings/cinemas",
        ),
      ),
    ).filter((entry) => entry.nativeId === venue.nativeId);
    if (entries.length !== 1 || entries[0]?.url !== venue.url)
      throw new Error("Vue ID/venue URL mismatch");
  }
  if (
    venue.provider === "Everyman" ||
    venue.provider === "Showcase" ||
    venue.provider === "CineworldUK"
  ) {
    const base = new URL(venue.url);
    const directory = venue.provider === "Everyman" ? "venues-list" : "cinemas";
    const entries = parseWebediaDirectory(
      JSON.parse(
        await getText(`${base.origin}/page-data/${directory}/page-data.json`),
      ),
    ).filter((entry) => entry.nativeId === venue.nativeId);
    if (entries.length !== 1 || `/${entries[0]?.slug}/` !== base.pathname)
      throw new Error("Webedia ID/venue URL mismatch");
  }
  const html =
    venue.provider === "OdeonUK" && !venue.addressSource
      ? await (
          await import("@waslaeuftin/cinema-providers/server")
        ).getCinemaTimesPage(venue.provider, venue.nativeId)
      : await getText(
          venue.nation === "Wales"
            ? (venue.addressSource ?? venue.url)
            : venue.url,
        );
  if (venue.nation === "Wales") {
    const hasPostcode = html
      .toUpperCase()
      .replace(/\s|&NBSP;/g, "")
      .includes(venue.postcode.replaceAll(" ", ""));
    const feature = /\/api\/0\.6\/(node|way)\/(\d+)(?:\/full)?\.json$/.exec(
      venue.coordinateSource,
    );
    if (!feature)
      throw new Error(`Unknown Welsh coordinate source: ${venue.name}`);
    const { elements } = JSON.parse(
      venue.addressSource === venue.coordinateSource
        ? html
        : await getText(venue.coordinateSource),
    ) as {
      elements: {
        type: string;
        id: number;
        lat: number;
        lon: number;
        tags?: Record<string, string>;
      }[];
    };
    const tags = elements.find(
      (e) => e.type === feature[1] && e.id === Number(feature[2]),
    )?.tags;
    const points = elements.filter((e) => e.type === "node");
    const centre = (axis: "lat" | "lon") => {
      const values = points.map((e) => e[axis]);
      return (Math.min(...values) + Math.max(...values)) / 2;
    };
    if (
      !points.length ||
      !tags ||
      (tags.amenity !== "cinema" &&
        !(venue.nativeId === "monmouth" && tags.amenity === "theatre") &&
        !(
          venue.nativeId === "rhyl" &&
          tags.building === "yes" &&
          tags["addr:housename"] === "Rhyl Childrens Village"
        )) ||
      (!hasPostcode && tags["addr:postcode"] !== venue.postcode) ||
      !(
        Math.abs(centre("lat") - venue.latitude) < 1e-7 &&
        Math.abs(centre("lon") - venue.longitude) < 1e-7
      )
    )
      throw new Error(`Coordinate/address evidence changed: ${venue.name}`);
    return;
  }
  if (venue.provider === "Picturehouse") {
    if (
      html.match(/\bCINEMA_ID\s*=\s*['"]([^'"]+)['"]/)?.[1] !== venue.nativeId
    )
      throw new Error("Picturehouse ID mismatch");
  } else if (!html.includes(venue.postcode)) {
    throw new Error(`Venue address changed: ${venue.name}`);
  }
  const coordinates =
    venue.coordinateSource === venue.url
      ? html
      : await getText(venue.coordinateSource);
  if (
    !coordinates.includes(String(venue.latitude)) ||
    !coordinates.includes(String(venue.longitude)) ||
    (venue.coordinateSource !== venue.url &&
      (!coordinates.includes(venue.postcode) ||
        !coordinates.includes('"amenity":"cinema"')))
  )
    throw new Error(`Coordinate/address evidence changed: ${venue.name}`);
}
