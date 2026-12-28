import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { fetchTextWithBun } from "@waslaeuftin/cinema-providers/internal/fetchText";
import { movieFallback } from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const origin = "https://www.haverfordwestcinema.co.uk";
const provider = "WelshIndependent";

interface Listing {
  "@type": string;
  "@id"?: string;
  name?: string;
  description?: string;
  image?: string[];
  genre?: string[];
  contentRating?: string;
  startDate?: string;
  eventStatus?: string;
  location?: { "@id": string };
  workPresented?: { "@id": string };
  offers?: { url: string; availability: string };
}

// The home page is a client-rendered widget. Film pages publish first-party
// ScreeningEvents with UTC starts and a date-specific link, but no session ID.
export async function getPalaceMovies(
  cinemaId: number,
  request = fetchTextWithBun,
  now = new Date(),
): Promise<ProviderCatalog> {
  const sitemap = await request(`${origin}/sitemap.xml`, {
    Accept: "application/xml",
  });
  if (sitemap.status !== 200)
    throw new Error(`Palace sitemap HTTP ${sitemap.status}`);
  const xml = load(sitemap.body, { xml: true });
  const films = new Set(
    xml("urlset > url > loc")
      .toArray()
      .map((node) => xml(node).text())
      .filter((url) =>
        /^https:\/\/www\.haverfordwestcinema\.co\.uk\/movies\/[a-z0-9-]+$/.test(
          url,
        ),
      ),
  );
  const movies: ProviderCatalog["movies"] = [];
  const showings: ProviderCatalog["showings"] = [];
  const seen = new Set<string>();
  for (const url of films) {
    const page = await request(url, { Accept: "text/html" });
    if (page.status !== 200)
      throw new Error(`Palace movie HTTP ${page.status}`);
    const $ = load(page.body);
    const graph = $('script[type="application/ld+json"]')
      .toArray()
      .flatMap((node) => {
        const data = JSON.parse($(node).text()) as { "@graph"?: Listing[] };
        return data["@graph"] ?? [];
      });
    const movie = graph.find(
      (item) => item["@type"] === "Movie" && item["@id"] === `${url}#movie`,
    );
    const name = movie?.name?.trim();
    if (!movie || !name) throw new Error("Palace movie identity mismatch");
    const providerFilmId = `haverfordwest:${url.slice(url.lastIndexOf("/") + 1)}`;
    const before = showings.length;
    for (const event of graph) {
      if (
        event["@type"] !== "ScreeningEvent" ||
        event.eventStatus !== "https://schema.org/EventScheduled"
      )
        continue;
      const start = moment.utc(event.startDate, "YYYY-MM-DDTHH:mm:ss[Z]", true);
      if (
        !start.isValid() ||
        event.workPresented?.["@id"] !== movie["@id"] ||
        event.location?.["@id"] !== `${origin}/#theater-haverfordwest`
      )
        throw new Error("Invalid Palace screening");
      if (start.isBefore(now)) continue;
      const date = start.clone().tz("Europe/London").format("YYYY-MM-DD");
      const bookingUrl = `${url}/showtimes/${date}?location=haverfordwest`;
      if (event.offers?.url !== bookingUrl)
        throw new Error("Invalid Palace booking URL");
      const screen = / – (Screen \d+)$/.exec(event.name ?? "")?.[1];
      const providerSessionId = `${providerFilmId}:${start.valueOf()}:${screen ?? ""}`;
      if (seen.has(providerSessionId))
        throw new Error("Duplicate Palace screening");
      seen.add(providerSessionId);
      showings.push({
        cinemaId,
        provider,
        providerFilmId,
        providerSessionId,
        movieName: name,
        dateTime: start.toDate(),
        bookingUrl,
        showingAdditionalData: screen ? [screen] : [],
        sourceMetadata: {
          booking: {
            bookable:
              event.offers.availability === "https://schema.org/InStock",
          },
        },
      });
    }
    if (showings.length > before)
      movies.push({
        cinemaId,
        provider,
        providerFilmId,
        name,
        sourceMetadata: {
          sourceUrl: url,
          fallback: movieFallback(
            {
              overview: movie.description,
              posterUrl: movie.image?.[0],
              genres: movie.genre,
              certification: movie.contentRating,
            },
            origin,
          ),
        },
      });
  }
  if (!showings.length) throw new Error("Empty Palace programme");
  return { provider, fetchedCinemaIds: [cinemaId], movies, showings };
}
