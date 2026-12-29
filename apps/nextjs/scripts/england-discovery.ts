import { z } from "zod";

import type { EnglandProvider, EnglandVenue } from "./england-directory";
import {
  englandProviderFields,
  englandVenues,
  parseVueDirectory,
  parseWebediaDirectory,
} from "./england-directory";
import { englandLocationEvidence } from "./england-location-evidence";

export interface EnglandCandidate {
  provider: EnglandProvider;
  nativeId: string;
  name: string;
  url: string;
  directoryUrl: string;
  address: string;
  postcode: string;
  locality: string;
  latitude: number | null;
  longitude: number | null;
  nation: string;
  locationSource: string | null;
  coordinateSource?: string;
  addressSource?: string;
  locationNotes?: string;
  evidenceSources?: string[];
  reviewed: boolean;
  error?: string;
}

const slug = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
const postcode = (value: string) =>
  value.match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i)?.[0].toUpperCase() ??
  "";
const text = async (url: string, init?: RequestInit) => {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error(`Public directory HTTP ${response.status}: ${url}`);
  return response.text();
};

export function parseTheLightSites(html: string) {
  return z
    .array(z.object({ title: z.string(), url: z.url() }))
    .parse(
      JSON.parse(
        html.match(/\bvar\s+__sites\s*=\s*(\[[^;]+\]);/)?.[1] ?? "null",
      ),
    );
}

export function parsePicturehouseDirectory(value: unknown) {
  return z
    .object({
      status: z.literal("success"),
      cinema_list: z.array(
        z.object({
          cinema_id: z.string(),
          slug: z.string(),
          name: z.string(),
          address1: z.string(),
          address2: z.string(),
          city: z.string(),
          latitude: z.string(),
          longitude: z.string(),
        }),
      ),
    })
    .parse(value).cinema_list;
}

const theaterSchema = z.object({
  name: z.string(),
  url: z.string(),
  address: z.object({
    streetAddress: z.string(),
    addressLocality: z.string(),
    postalCode: z.string(),
    addressRegion: z.string().optional(),
  }),
  geo: z.object({ latitude: z.number(), longitude: z.number() }),
});

export function parseWebediaTheaters(html: string) {
  for (const match of html.matchAll(
    /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    const parsed: unknown = JSON.parse(match[1] ?? "null");
    const result = z
      .object({
        "@type": z.literal("ItemList"),
        itemListElement: z.array(z.object({ item: theaterSchema })),
      })
      .safeParse(parsed);
    if (result.success)
      return result.data.itemListElement.map((entry) => entry.item);
  }
  throw new Error("Missing Webedia venue ItemList");
}

function candidate(
  provider: EnglandProvider,
  nativeId: string,
  name: string,
  url: string,
  directoryUrl: string,
): EnglandCandidate {
  return {
    provider,
    nativeId,
    name,
    url,
    directoryUrl,
    address: "",
    postcode: "",
    locality: "",
    latitude: null,
    longitude: null,
    nation: "Unverified",
    locationSource: null,
    reviewed: englandVenues.some(
      (venue) => venue.provider === provider && venue.nativeId === nativeId,
    ),
  };
}

async function mapLimited<T>(entries: T[], work: (entry: T) => Promise<void>) {
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, entries.length) }, async () => {
      while (index < entries.length) {
        const entry = entries[index++];
        if (entry !== undefined) await work(entry);
      }
    }),
  );
}

export async function discoverEngland(provider?: string, nativeId?: string) {
  if (provider && !Object.hasOwn(englandProviderFields, provider))
    throw new Error("Unknown discovery provider");
  const candidates: EnglandCandidate[] = [];
  for (const chain of Object.keys(englandProviderFields) as EnglandProvider[]) {
    if (provider && chain !== provider) continue;
    if (chain === "MyVue") {
      const directoryUrl =
        "https://www.myvue.com/api/microservice/showings/cinemas";
      const rows = parseVueDirectory(JSON.parse(await text(directoryUrl)));
      const venues = rows
        .filter((row) => !nativeId || row.nativeId === nativeId)
        .map((row) =>
          candidate(
            chain,
            row.nativeId,
            `Vue ${new URL(row.url).pathname.split("/")[2] ?? row.nativeId}`,
            row.url,
            directoryUrl,
          ),
        );
      await mapLimited(venues, async (entry) => {
        try {
          if (new URL(entry.url).origin !== "https://www.myvue.com")
            throw new Error("Unexpected Vue venue host");
          const html = await text(entry.url);
          const address = html.match(
            /"cinemaAddress":\{"value":("(?:\\.|[^"\\])*")/,
          )?.[1];
          entry.address = address
            ? z.string().parse(JSON.parse(address)).trim()
            : "";
          entry.postcode = postcode(entry.address);
          const lines = entry.address
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
          entry.locality = lines.at(-2) ?? "";
          // Published Irish Eircodes identify the Irish venue addresses; unlike
          // EUR this is geographic evidence. They are excluded, not approved.
          if (/^(?:[A-Z]\d{2}|D6W)\s?[A-Z\d]{4}$/i.test(lines.at(-1) ?? "")) {
            entry.nation = "Ireland";
            entry.locationSource = entry.url;
          }
          const coords = html
            .match(/"cinemaLocationCoordinates":\{"value":"([^"\\]+)"/)?.[1]
            ?.split(",")
            .map(Number);
          entry.latitude = coords?.[0] ?? null;
          entry.longitude = coords?.[1] ?? null;
          entry.coordinateSource = entry.url;
        } catch (error) {
          entry.error = String(error);
        }
      });
      candidates.push(...venues);
    } else if (chain === "Everyman" || chain === "Showcase") {
      const origin =
        chain === "Everyman"
          ? "https://www.everymancinema.com"
          : "https://www.showcasecinemas.co.uk";
      const path = chain === "Everyman" ? "venues-list" : "cinemas";
      const directoryUrl = `${origin}/${path}/`;
      const ids = parseWebediaDirectory(
        JSON.parse(await text(`${origin}/page-data/${path}/page-data.json`)),
      );
      const theaters = parseWebediaTheaters(await text(directoryUrl));
      for (const row of ids) {
        if (nativeId && row.nativeId !== nativeId) continue;
        const matches = theaters.filter(
          (theater) =>
            new URL(theater.url).pathname
              .split("/")[2]
              ?.split("-")[0]
              ?.toUpperCase() === row.nativeId,
        );
        const entry = candidate(
          chain,
          row.nativeId,
          row.slug.split("/").at(-1) ?? row.nativeId,
          `${origin}/${row.slug}/`,
          directoryUrl,
        );
        if (matches.length === 1 && matches[0]) {
          const theater = matches[0];
          entry.name = `${chain} ${theater.name}`;
          entry.locality = theater.address.addressLocality;
          entry.postcode = theater.address.postalCode;
          entry.address = `${theater.address.streetAddress}, ${entry.locality}, ${entry.postcode}`;
          entry.latitude = theater.geo.latitude;
          entry.longitude = theater.geo.longitude;
        } else
          entry.error = "Missing/ambiguous venue address in directory ItemList";
        candidates.push(entry);
      }
    } else if (chain === "Picturehouse") {
      const directoryUrl = "https://www.picturehouses.com/ajax-cinema-list";
      // Ordinary guest-page CSRF/session flow used by the public selector.
      // Never retry a challenge or use a browser's authenticated cookies.
      const response = await fetch(
        "https://www.picturehouses.com/cinema/arts-picturehouse-cambridge",
        { signal: AbortSignal.timeout(30_000) },
      );
      if (!response.ok)
        throw new Error(`Picturehouse guest page HTTP ${response.status}`);
      const html = await response.text();
      const token = html.match(
        /url:\s*"https:\/\/www.picturehouses.com\/ajax-cinema-list",\s*type:\s*"POST",\s*data:\s*\{\s*_token:\s*"([^"]+)"/,
      )?.[1];
      if (!token)
        throw new Error("Missing ordinary Picturehouse guest CSRF context");
      const cookie = response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ");
      const rows = parsePicturehouseDirectory(
        JSON.parse(
          await text(directoryUrl, {
            method: "POST",
            headers: {
              cookie,
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ _token: token }).toString(),
          }),
        ),
      );
      for (const row of rows) {
        if (nativeId && row.cinema_id !== nativeId) continue;
        const entry = candidate(
          chain,
          row.cinema_id,
          `${row.name} Picturehouse`,
          `https://www.picturehouses.com/cinema/${row.slug}`,
          directoryUrl,
        );
        entry.address = [row.address1, row.address2, row.city]
          .filter(Boolean)
          .join(", ");
        entry.locality = row.address2;
        entry.postcode = postcode(entry.address);
        entry.latitude = row.latitude.trim() ? Number(row.latitude) : null;
        entry.longitude = row.longitude.trim() ? Number(row.longitude) : null;
        candidates.push(entry);
      }
    } else {
      const directoryUrl = "https://cambridge.thelight.co.uk/cinema/guide";
      const sites = parseTheLightSites(await text(directoryUrl));
      const entries = sites
        .filter(
          (site) =>
            !nativeId || new URL(site.url).hostname.split(".")[0] === nativeId,
        )
        .map((site) => {
          const url = new URL(site.url);
          if (
            !/^[a-z]+\.thelight\.co\.uk$/.test(url.hostname) ||
            url.protocol !== "https:"
          )
            throw new Error("Unexpected The Light venue host");
          const entry = candidate(
            chain,
            url.hostname.split(".")[0] ?? "",
            `The Light ${site.title}`,
            `${url.origin}/cinema/guide`,
            directoryUrl,
          );
          entry.locality = site.title;
          return entry;
        });
      await mapLimited(entries, async (entry) => {
        try {
          const html = await text(entry.url);
          entry.address =
            html.match(/<p class="address">([^<]+)<\/p>/)?.[1]?.trim() ?? "";
          entry.postcode = postcode(entry.address);
          // Not all Light guides publish a cinema-specific pin. Do not silently
          // substitute a postcode centroid for a venue coordinate.
          const pilot = englandVenues.find(
            (venue) =>
              venue.provider === chain && venue.nativeId === entry.nativeId,
          );
          if (pilot) {
            entry.latitude = pilot.latitude;
            entry.longitude = pilot.longitude;
          }
        } catch (error) {
          entry.error = String(error);
        }
      });
      candidates.push(...entries);
    }
  }
  // Authoritative postcode country data, NOT GBP, bounding boxes or UK flags.
  const postcodes = [
    ...new Set(candidates.map((entry) => entry.postcode).filter(Boolean)),
  ];
  const countries = new Map<string, string>();
  for (let offset = 0; offset < postcodes.length; offset += 100) {
    const result = z
      .object({
        result: z.array(
          z.object({
            query: z.string(),
            result: z.object({ country: z.string() }).nullable(),
          }),
        ),
      })
      .parse(
        JSON.parse(
          await text("https://api.postcodes.io/postcodes", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              postcodes: postcodes.slice(offset, offset + 100),
            }),
          }),
        ),
      );
    for (const row of result.result)
      if (row.result)
        countries.set(
          row.query.replace(/\s/g, "").toUpperCase(),
          row.result.country,
        );
  }
  for (const entry of candidates) {
    if (entry.nation === "Ireland") continue;
    entry.nation =
      countries.get(entry.postcode.replace(/\s/g, "").toUpperCase()) ??
      "Unverified";
    if (entry.nation !== "Unverified")
      entry.locationSource = `https://api.postcodes.io/postcodes/${encodeURIComponent(entry.postcode)}`;
  }
  await mapLimited(candidates, async (entry) => {
    try {
      Object.assign(entry, await resolveCandidateLocation(entry));
    } catch (error) {
      // Evidence drift/unavailability must not leave an old pin/country usable.
      entry.nation = "Unverified";
      entry.locationSource = null;
      entry.latitude = null;
      entry.longitude = null;
      entry.error = String(error);
    }
  });
  const excluded = candidates.filter(
    (entry) => entry.nation !== "England" && entry.nation !== "Unverified",
  );
  const eligible = candidates.filter((entry) => !excluded.includes(entry));
  const counts = Object.fromEntries(
    Object.keys(englandProviderFields)
      .filter((chain) => !provider || provider === chain)
      .map((chain) => [
        chain,
        {
          candidates: eligible.filter((entry) => entry.provider === chain)
            .length,
          verifiedEngland: eligible.filter(
            (entry) => entry.provider === chain && entry.nation === "England",
          ).length,
          reviewed: eligible.filter(
            (entry) => entry.provider === chain && entry.reviewed,
          ).length,
          unverified: eligible.filter(
            (entry) =>
              entry.provider === chain && entry.nation === "Unverified",
          ).length,
        },
      ]),
  );
  return { version: 1, counts, candidates: eligible, excluded };
}

// Only the explicitly researched identities are supplemented. The live directory,
// first-party address and independently identified cinema object must all agree
// with the recorded observations; an ID alone never authorizes a correction.
export async function resolveCandidateLocation(
  entry: EnglandCandidate,
  getText: (url: string) => Promise<string> = text,
): Promise<EnglandCandidate> {
  const evidence = englandLocationEvidence.find(
    (row) => row.provider === entry.provider && row.nativeId === entry.nativeId,
  );
  // A correction must never override a live foreign-country exclusion.
  if (!evidence || !["England", "Unverified"].includes(entry.nation))
    return entry;
  const origin =
    entry.provider === "MyVue"
      ? "https://www.myvue.com"
      : entry.provider === "Everyman"
        ? "https://www.everymancinema.com"
        : entry.provider === "Picturehouse"
          ? "https://www.picturehouses.com"
          : `https://${evidence.nativeId}.thelight.co.uk`;
  if (
    entry.url !== `${origin}${evidence.path}` ||
    entry.address !== evidence.originalAddress ||
    ("locality" in evidence &&
      (entry.locality !== evidence.locality ||
        entry.name !== `The Light ${evidence.locality}` ||
        entry.postcode !== evidence.postcode)) ||
    entry.error
  )
    throw new Error("Location evidence identity/directory address changed");
  const html = await getText(evidence.addressSource);
  // Picturehouse pages also contain other cinemas/travel postcodes. Scope the
  // address check to this venue's address block, including its nested divs.
  let addressHtml = html;
  if (entry.provider === "TheLight")
    addressHtml =
      html.match(/<p class="address">([^<]+)<\/p>/)?.[1]?.trim() ?? "";
  if (entry.provider === "Picturehouse") {
    const start = html.indexOf('<div class="cinemaAdrass">');
    addressHtml = "";
    if (start !== -1) {
      let depth = 0;
      for (const tag of html.slice(start).matchAll(/<\/?div\b[^>]*>/g)) {
        depth += tag[0].startsWith("</") ? -1 : 1;
        if (depth === 0) {
          addressHtml = html.slice(start, start + tag.index + tag[0].length);
          break;
        }
      }
    }
  }
  if (
    !evidence.sourceText.every((part) => addressHtml.includes(part)) ||
    (entry.provider === "TheLight" &&
      addressHtml !== evidence.originalAddress) ||
    ("venueBuilding" in evidence && !html.includes(evidence.venueBuilding))
  )
    throw new Error("First-party venue address evidence changed");
  const pin = "pin" in evidence ? evidence.pin : undefined;
  const osmUrl = pin
    ? `https://www.openstreetmap.org/api/0.6/way/${pin.way}/full.json`
    : `https://www.openstreetmap.org/api/0.6/node/${evidence.osmNode}.json`;
  const elements = z
    .object({
      elements: z.array(
        z.object({
          type: z.enum(["node", "way"]),
          id: z.number(),
          lat: z.number().optional(),
          lon: z.number().optional(),
          nodes: z.array(z.number()).optional(),
          tags: z.record(z.string(), z.string()).optional(),
        }),
      ),
    })
    .parse(JSON.parse(await getText(osmUrl))).elements;
  const object = elements.find(
    (element) =>
      element.type === (pin ? "way" : "node") &&
      String(element.id) === (pin ? pin.way : evidence.osmNode),
  );
  if (
    !object ||
    ("venueBuilding" in evidence
      ? object?.tags?.amenity !== undefined
      : object?.tags?.amenity !== "cinema") ||
    !Object.entries(evidence.osmTags).every(
      ([key, value]) => object.tags?.[key] === value,
    )
  )
    throw new Error("Independent cinema identity/address evidence changed");
  if (
    "coordinates" in evidence &&
    (object.lat !== evidence.coordinates[0] ||
      object.lon !== evidence.coordinates[1])
  )
    throw new Error("Observed cinema node geometry changed");
  if (pin) {
    const polygon = object.nodes?.map((id) =>
      elements.find((node) => node.type === "node" && node.id === id),
    );
    if (
      !polygon ||
      polygon.length < 4 ||
      polygon.some((node) => node?.lat == null || node.lon == null)
    )
      throw new Error("Missing cinema footprint geometry");
    if (
      "geometry" in pin &&
      (object.nodes?.[0] !== object.nodes?.at(-1) ||
        JSON.stringify(
          polygon.map((node) => [node?.id, node?.lat, node?.lon]),
        ) !== pin.geometry)
    )
      throw new Error("Observed cinema footprint geometry changed");
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i];
      const b = polygon[j];
      if (a?.lat == null || a.lon == null || b?.lat == null || b.lon == null)
        continue;
      if (
        a.lat > pin.latitude !== b.lat > pin.latitude &&
        pin.longitude <
          ((b.lon - a.lon) * (pin.latitude - a.lat)) / (b.lat - a.lat) + a.lon
      )
        inside = !inside;
    }
    if (!inside)
      throw new Error("Observed venue pin is outside the cinema footprint");
  }
  const terminated = "terminated" in evidence ? evidence.terminated : undefined;
  const countryUrl = terminated
    ? `https://findthatpostcode.uk/postcodes/${encodeURIComponent(evidence.postcode)}.json`
    : `https://api.postcodes.io/postcodes/${encodeURIComponent(evidence.postcode)}`;
  const countryData: unknown = JSON.parse(await getText(countryUrl));
  if (terminated) {
    z.object({
      data: z.object({
        attributes: z.object({
          pcds: z.literal(evidence.postcode),
          ctry: z.literal("E92000001"),
          ctry_name: z.literal("England"),
          doterm: z.literal(terminated),
        }),
      }),
    }).parse(countryData);
  } else {
    z.object({
      result: z.object({
        country: z.literal("England"),
        postcode: z.literal(evidence.postcode),
      }),
    }).parse(countryData);
  }
  return {
    ...entry,
    address: evidence.address,
    postcode: evidence.postcode,
    nation: "England",
    locationSource: countryUrl,
    addressSource: evidence.addressSource,
    latitude: pin?.latitude ?? object.lat ?? null,
    longitude: pin?.longitude ?? object.lon ?? null,
    coordinateSource: pin?.source ?? osmUrl,
    evidenceSources: [
      evidence.addressSource,
      osmUrl,
      countryUrl,
      ...(pin ? [pin.source] : []),
    ],
    locationNotes: terminated
      ? `Operator still publishes postcode terminated ${terminated}; ONS historical country verified, not a current delivery postcode.`
      : pin && "geometry" in pin
        ? "First-party address and exact reviewed OSM venue footprint; bounding-box midpoint, not an entrance or postcode centroid."
        : "First-party address and independent cinema-node evidence; no centroid coordinates.",
  };
}

export function candidateVenue(entry: EnglandCandidate): EnglandVenue {
  if (
    entry.nation !== "England" ||
    !entry.locationSource ||
    !entry.address ||
    !entry.postcode ||
    !entry.locality ||
    entry.latitude == null ||
    entry.longitude == null ||
    !Number.isFinite(entry.latitude) ||
    !Number.isFinite(entry.longitude) ||
    entry.latitude === 0 ||
    entry.longitude === 0 ||
    entry.error
  )
    throw new Error(
      "Candidate needs verified English address and cinema-specific coordinates before review/registration",
    );
  const pilot = englandVenues.find(
    (venue) =>
      venue.provider === entry.provider && venue.nativeId === entry.nativeId,
  );
  if (pilot) return pilot;
  return {
    provider: entry.provider,
    nativeId: entry.nativeId,
    name: entry.name,
    slug: slug(entry.name),
    nation: "England",
    country: "UNITED_KINGDOM",
    address: entry.address,
    postcode: entry.postcode,
    latitude: entry.latitude,
    longitude: entry.longitude,
    city: {
      name: entry.locality,
      slug: slug(entry.locality),
      country: "UNITED_KINGDOM",
      latitude: null,
      longitude: null,
    },
    url: entry.url,
    coordinateSource: entry.coordinateSource ?? entry.directoryUrl,
  };
}

// Optional explicit OSM cinema object for candidates whose first-party directory
// omits a venue pin. A postcode centroid is NEVER accepted as a cinema geotag.
export async function supplementCandidateCoordinates(
  entry: EnglandCandidate,
  nodeId: string,
  getText: (url: string) => Promise<string> = text,
) {
  if (!/^[1-9]\d*$/.test(nodeId))
    throw new Error("--osm-node requires a numeric cinema node ID");
  const url = `https://www.openstreetmap.org/api/0.6/node/${nodeId}.json`;
  const node = z
    .object({
      elements: z.tuple([
        z.object({
          lat: z.number(),
          lon: z.number(),
          tags: z.record(z.string(), z.string()),
        }),
      ]),
    })
    .parse(JSON.parse(await getText(url))).elements[0];
  const tags = node.tags;
  const nodePostcode = tags["addr:postcode"] ?? "";
  const normalizePostcode = (value: string) =>
    value.replace(/\s/g, "").toUpperCase();
  const site = tags.website ?? tags["contact:website"];
  const exactWebsite =
    site &&
    new URL(site).hostname === new URL(entry.url).hostname &&
    (entry.provider === "TheLight" ||
      new URL(site).pathname.replace(/\/$/, "") ===
        new URL(entry.url).pathname.replace(/\/$/, ""));
  const sameOperator = [tags.name, tags.brand, tags.operator].some((value) =>
    value
      ?.toLowerCase()
      .includes(
        entry.provider === "TheLight" ? "light" : entry.provider.toLowerCase(),
      ),
  );
  if (
    tags.amenity !== "cinema" ||
    !nodePostcode ||
    !sameOperator ||
    (entry.postcode
      ? normalizePostcode(entry.postcode) !== normalizePostcode(nodePostcode)
      : !exactWebsite)
  )
    throw new Error("OSM node is not an unambiguous matching cinema/address");
  const countryUrl = `https://api.postcodes.io/postcodes/${encodeURIComponent(nodePostcode)}`;
  const country = z
    .object({ result: z.object({ country: z.string() }) })
    .parse(JSON.parse(await getText(countryUrl)));
  if (country.result.country !== "England")
    throw new Error("OSM cinema postcode is not verified English");
  return {
    ...entry,
    postcode: nodePostcode,
    latitude: node.lat,
    longitude: node.lon,
    nation: "England",
    locationSource: countryUrl,
    coordinateSource: url,
  };
}
