import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

import type { IrelandVenue } from "./ireland-venues";

export function addressSource(v: IrelandVenue) {
  switch (v.provider) {
    case "IMC":
      return "https://imc.ie/";
    case "Arc":
      return `${v.url}cinema-info`;
    case "OdeonIE":
      return `https://prod-beta.odeoncinemas.ie/cinemas/${v.id}/`;
    case "MoviesAt":
      return v.coordinateSource;
    default:
      return v.url;
  }
}

// Reviewed OSM labels (not necessarily current trading names).
const osmNames: Record<string, string> = {
  "Omniplex:drogheda-scotch-hall": "Scotch Hall Shopping Centre",
  "Omniplex:balbriggan": "Omniplex Balbriggan",
  "Omniplex:dublin-rathmines": "Rathmines Omniplex",
  "Omniplex:galway": "Omniplex D’LUXX",
  "Omniplex:killarney": "Omniplex Killarney",
  "Omniplex:mullingar": "Omniplex Mullingar",
  "Omniplex:shannon": "Omniplex Cinema",
  "Omniplex:sligo": "Omniplex Sligo",
  "Omniplex:tralee": "Tralee Omniplex",
  "Omniplex:wexford": "Wexford Omniplex",
  "IMC:ballina": "IMC Ballina",
  "IMC:clonmel": "IMC Clonmel",
  "IMC:dundalk": "IMC Dundalk",
  "IMC:dun-laoghaire": "IMC Dun Laoghaire",
  "IMC:galway-headford-road": "IMC Galway",
  "IMC:galway-oranmore": "IMC Oranmore",
  "IMC:kilkenny-barrack-street": "IMC Kilkenny Barrack Street",
  "IMC:mullingar": "IMC Cinema",
  "IMC:savoy": "The Savoy Cinema",
  "IMC:thurles": "Irish Multiplex Cinemas Thurles",
  "IMC:tullamore": "IMC Tullamore",
  "Arc:drogheda": "Drogheda Town Centre",
  "Arc:mallow": "The Arc Cinema Mallow",
  "Arc:midleton": "Arc Cinema Midleton",
  "Arc:navan": "Arc Cinema",
  "OdeonIE:blanchardstown": "Odeon Blanchardstown",
  "OdeonIE:charlestown": "Odeon Charlestown",
  "OdeonIE:coolock": "Odeon Coolock",
  "OdeonIE:point-square": "Odeon Point Square",
  "MoviesAt:dundrum": "Movies@ Dundrum",
  "MoviesAt:swords": "Movies@Swords",
  "MoviesAt:gorey": "Movies @ Gorey",
  "MoviesAt:dungarvan": "MOVIES@Dungarvan",
  "MoviesAt:the-square": "Movies@ The Square",
  "CineworldIE:X07A4": "Cineworld Cinema Dublin",
};

const feature = z.object({
  osm_type: z.enum(["node", "way"]),
  osm_id: z.number(),
  lat: z.string(),
  lon: z.string(),
  name: z.string(),
  category: z.string(),
  type: z.string(),
  address: z.object({
    country_code: z.literal("ie"),
    county: z.string().optional(),
    road: z.string().optional(),
    town: z.string().optional(),
    village: z.string().optional(),
    city_district: z.string().optional(),
    region: z.string().optional(),
  }),
});
type Feature = z.infer<typeof feature>;

function verifyPin(v: IrelandVenue, rows: Feature[]) {
  const matches = rows.filter(
    (r) =>
      v.coordinateSource ===
      `https://www.openstreetmap.org/${r.osm_type}/${r.osm_id}`,
  );
  const row = matches[0];
  const key = `${v.provider}:${v.id}`;
  const mall =
    key === "Arc:drogheda" || key === "Omniplex:drogheda-scotch-hall";
  const label =
    osmNames[key] ??
    (v.provider === "OdeonIE"
      ? "Odeon"
      : v.provider === "Arc"
        ? "The Arc Cinema"
        : v.provider);
  if (
    !row ||
    matches.length !== 1 ||
    row.name !== label ||
    row.category !== (mall ? "shop" : "amenity") ||
    row.type !== (mall ? "mall" : "cinema") ||
    Number(row.lat) !== v.latitude ||
    Number(row.lon) !== v.longitude
  )
    throw new Error(`${v.name}: OSM identity or coordinates changed`);
  return row.address;
}

const normalize = (s: string) =>
  s
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&#39;", "'")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\brd\b/g, "road")
    .replace(/\bcounty\b/g, "co")
    .replace(/(\d)[-–](?=\d)/g, "$1to")
    .replace(/[^a-z0-9]/g, "");

function single(html: string, pattern: RegExp) {
  const results = new Set(Array.from(html.matchAll(pattern), (m) => m[1]));
  return results.size === 1 ? ([...results][0] ?? "") : "";
}

function operatorAddress(
  v: IrelandVenue,
  html: string,
  osm?: Feature["address"],
) {
  switch (v.provider) {
    case "MyVue": {
      const pin = single(
        html,
        /<iframe[^>]+maps\/embed\/v1\/place\?[^>]+&amp;q=([^"]+)"/g,
      );
      if (
        v.coordinateSource !== v.url ||
        pin !== `${v.latitude}, ${v.longitude}`
      )
        throw new Error(`${v.name}: Vue coordinates changed`);
      return single(
        html,
        /<address class="cinema-location__address">([\s\S]*?)<\/address>/g,
      );
    }
    case "IMC": {
      // Bind the address card to its own showtimes link, not the navigation.
      const cards = html
        .split('<h3 class="card-title text-start">')
        .slice(1)
        .filter((card) =>
          card.includes(
            `href="${new URL(v.url).pathname}" class="btn-view-cinema"`,
          ),
        );
      const card = cards[0];
      if (!card || cards.length !== 1) return "";
      return single(
        card,
        /<div class="card-text [^"]*">([\s\S]*?)<div class="button-wrapper">/g,
      )
        .replace("Golden Island</div>", "Golden Island, Athlone</div>")
        .replace(
          /(Dublin 1|Santry)<\/div>\s*<div>County Dublin/,
          (_, town: string) =>
            town === "Santry" ? "Santry, Dublin" : "Dublin 1",
        );
    }
    case "Omniplex": {
      const block = single(
        html,
        /<div class="text-white\/80">((?:<p>[^<]*<\/p>)+)<a href="https:\/\/www.google.com\/maps\/search\//g,
      );
      if (v.id === "nutgrove") return block;
      const title = block
        .match(/^<p>Omniplex Cinema ([^<]+)<\/p>/)?.[1]
        ?.replace("Rosccomon", "Roscommon");
      if (!title || normalize(title) !== normalize(v.id)) return "";
      let address = block
        .slice(block.indexOf("</p>") + 4)
        .replaceAll(/<\/?p>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace("Ballinalsoe", "Ballinasloe")
        .replace("Waterford City", "Waterford")
        .replace(/\bSt,/, "Street,");
      if (v.id === "drogheda-scotch-hall") address = `Scotch Hall, ${address}`;
      if (
        v.id === "mullingar" &&
        html.includes("Located in the Mullingar Business Park,")
      )
        address = address.replace(
          "Harbour Street, Commons,",
          "Mullingar Business Park,",
        );
      // Some footers give the town only in the venue heading.
      if (!address.includes(`${v.city}, Co`))
        address = address.replace(/, (Co\.? |County )/, `, ${v.city}, $1`);
      return address;
    }
    case "Arc":
      return v.id === "drogheda"
        ? single(html, /Find us in ([^<]+)<\/p>/g)
        : single(html, /ADDRESS:<\/h3>\s*<p>([^<]+)<\/p>/g)
            .replace(" St,", " Street,")
            .replace(/, Ireland$/, "");
    case "OdeonIE": {
      let address = single(
        html,
        /<span itemprop="streetAddress">(.*?)<\/span><\/a>/g,
      );
      if (!address) return "";
      if (
        v.id === "blanchardstown" &&
        html.includes("Blanchardstown Shopping Centre")
      )
        address = `Blanchardstown Shopping Centre, ${address}`;
      if (
        v.id === "point-square" &&
        html.includes("3rd Floor of the Point Village Shopping Centre")
      )
        address = `3rd Floor, Point Village Shopping Centre, ${address}`;
      if (v.id === "newbridge") {
        // Two sides of Whitewater: require the reviewed discrepancy to persist.
        if (osm?.road !== "Athgarvan Road" || !address.includes("Main Street"))
          return "";
        address = address.replace("Main Street", osm.road);
      }
      if (v.id === "cavan") return address.replace("Cavan Town", "Cavan, Co.");
      if (v.id === "charlestown")
        return address.replace(
          "Margaret&#39;s Road",
          "Margaret's Road, Dublin",
        );
      if (v.id === "coolock") return `${address}, Dublin`;
      return v.city === "Dublin" || v.id === "waterford"
        ? address
        : `${address}, ${osm?.county ?? ""}`;
    }
    case "MoviesAt": {
      if (
        !osm?.road ||
        !osm.county ||
        ![osm.town, osm.village, osm.city_district, osm.region].some((s) =>
          s?.split(" ").includes(v.city),
        )
      )
        return "";
      return `${osm.road}, ${v.city}, ${osm.county}`;
    }
    case "CineworldIE":
      return single(html, /How to find us<\/h2>((?:<div>[^<]+<\/div>)+)/g)
        .replace(", IR ", ", ")
        .replace(", Ireland", "");
  }
}

async function readPublic(url: string) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    headers: {
      "User-Agent":
        "WasLaeuftIn/1.0 (cinema directory review; https://waslaeuft.in)",
    },
  });
  if (!response.ok) throw new Error(`Location HTTP ${response.status}: ${url}`);
  return response.text();
}

export async function validateIrelandLocations(
  venues: IrelandVenue[],
  read = readPublic,
) {
  const cache = new Map<string, string>();
  const get = async (url: string) => {
    const cached = cache.get(url);
    if (cached !== undefined) return cached;
    if (cache.size && read === readPublic) await delay(1100);
    const body = await read(url);
    cache.set(url, body);
    return body;
  };
  const ids = venues.flatMap((v) => {
    const match = /^https:\/\/www\.openstreetmap\.org\/(node|way)\/(\d+)$/.exec(
      v.coordinateSource,
    );
    return match ? [`${match[1] === "node" ? "N" : "W"}${match[2]}`] : [];
  });
  const rows: Feature[] = [];
  for (let i = 0; i < ids.length; i += 40) {
    const url = `https://nominatim.openstreetmap.org/lookup?osm_ids=${ids.slice(i, i + 40).join(",")}&format=jsonv2&addressdetails=1`;
    rows.push(...feature.array().parse(JSON.parse(await get(url))));
  }
  for (const v of venues) {
    const nutgrove = v.provider === "Omniplex" && v.id === "nutgrove";
    const osm =
      v.provider === "MyVue" || nutgrove ? undefined : verifyPin(v, rows);
    if (nutgrove) {
      const listings = (await get(v.coordinateSource)).replaceAll(
        "&quot;",
        '"',
      );
      const pin = single(
        listings,
        /"id":12343,"name":"Omniplex Nutgrove Shopping Centre","county":"Dublin",("lat":"[^"]+","lon":"[^"]+")/g,
      );
      if (pin !== `"lat":"${v.latitude}","lon":"${v.longitude}"`)
        throw new Error(`${v.name}: Entertainment.ie coordinates changed`);
    }
    const html = v.provider === "MoviesAt" ? "" : await get(addressSource(v));
    const observed = operatorAddress(v, html, osm);
    if (!observed || normalize(`${observed}, Ireland`) !== normalize(v.address))
      throw new Error(
        `${v.name}: address evidence changed at ${addressSource(v)}`,
      );
  }
}
