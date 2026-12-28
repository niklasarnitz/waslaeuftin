import { load } from "cheerio";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  describeFailedResponse,
  fetchTextWithBun,
} from "@waslaeuftin/cinema-providers/internal/fetchText";
import { plainText } from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const PROVIDER = "Cinebot";
type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as ObjectValue)
    : {};

/** Mapping is a venue slug, including dotted slugs such as s.tommasomoro. */
export const getCinebotMovies = async (
  cinemaId: number,
  mapping: string,
  request: typeof fetchTextWithBun = fetchTextWithBun,
): Promise<ProviderCatalog> => {
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    mapping.length > 100 ||
    !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(mapping)
  )
    throw new Error("Cinebot: invalid cinema or venue slug mapping");

  const origin = "https://ticket.cinebot.it";
  const base = `${origin}/${mapping}/`;
  const sourceUrl = `${base}programmazione`;
  const fetchedAt = new Date().toISOString();
  const read = async (url: string) => {
    const response = await request(url, { Accept: "text/html" });
    // No retry, captcha, login, CSRF, checkout or alternate transport requests.
    if (response.status !== 200)
      throw new Error(`Cinebot: ${describeFailedResponse(response)}`);
    return load(response.body);
  };
  const scoped = (value: unknown) => {
    if (typeof value !== "string")
      throw new Error("Cinebot: missing native link");
    const url = new URL(value, base);
    // Public JSON-LD currently emits http links, even on the HTTPS site.
    if (url.protocol === "http:") url.protocol = "https:";
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith(`/${mapping}/`)
    )
      throw new Error("Cinebot: unscoped native link");
    return url;
  };
  const $ = await read(sourceUrl);
  const ids = new Set<string>();
  for (const anchor of $(".prog-spettacolo a[href]").toArray()) {
    const url = scoped($(anchor).attr("href"));
    const id = /^evento\/([1-9]\d*)(?:_[^/]+)?$/.exec(
      url.pathname.slice(base.length - origin.length),
    )?.[1];
    if (!id) throw new Error("Cinebot: malformed programme event link");
    ids.add(id);
  }
  if (!ids.size) throw new Error("Cinebot: empty or unrecognised programme");

  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings: ProviderCatalog["showings"] = [];
  let venueKey: string | undefined;
  for (const sessionId of ids) {
    const bookingUrl = `${base}evento/${sessionId}`;
    const page = await read(bookingUrl);
    const events: ObjectValue[] = [];
    for (const script of page('script[type="application/ld+json"]').toArray()) {
      let value: unknown;
      try {
        // Some first-party descriptions contain literal CR/LF inside JSON
        // strings. Escape only those controls, preserving the exact value;
        // do not repair quotes, invent fields or interpret arbitrary scripts.
        const json = page(script)
          .text()
          .replace(/"(?:\\.|[^"\\])*"/g, (string) =>
            string.replace(
              /[\r\n\t]/g,
              (control) =>
                `\\u${control.charCodeAt(0).toString(16).padStart(4, "0")}`,
            ),
          );
        value = JSON.parse(json);
      } catch {
        throw new Error("Cinebot: malformed event JSON-LD");
      }
      if (object(value)["@type"] === "Event") events.push(object(value));
    }
    if (events.length !== 1)
      throw new Error("Cinebot: missing or ambiguous native event");
    const event = events[0]!;
    const work = object(event.workPresented);
    // Cinebot labels LIVE THEATRE as Movie / MovieTheater too. Those types,
    // runtime, title and ticket availability are NOT proof of a film. Require
    // an explicit first-party TMDB movie identity and exclude performer events.
    const tmdbId =
      typeof work.sameAs === "string"
        ? /^https:\/\/www\.themoviedb\.org\/movie\/([1-9]\d*)\/?$/.exec(
            work.sameAs,
          )?.[1]
        : undefined;
    if (work["@type"] !== "Movie" || !tmdbId || event.performer) continue;
    if (!Number.isSafeInteger(Number(tmdbId)))
      throw new Error("Cinebot: invalid TMDB movie identity");
    const poster = scoped(work.image);
    const filmId = /^titolo\/([1-9]\d*)\/locandina(?:\/hq)?$/.exec(
      poster.pathname.slice(base.length - origin.length),
    )?.[1];
    const name = plainText(work.name);
    if (!filmId || !name || plainText(event.name) !== name)
      throw new Error("Cinebot: conflicting or missing film identity");
    const offer = scoped(object(event.offers).url);
    if (offer.pathname !== `/${mapping}/evento/${sessionId}`)
      throw new Error("Cinebot: conflicting native session");
    if (
      typeof event.startDate !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(
        event.startDate,
      ) ||
      !Number.isFinite(Date.parse(event.startDate))
    )
      throw new Error("Cinebot: invalid or offsetless session time");
    const location = object(event.location);
    const address = object(location.address);
    if (
      location["@type"] !== "MovieTheater" ||
      !plainText(location.name) ||
      !plainText(address.addressLocality) ||
      address.addressCountry !== "IT"
    )
      throw new Error("Cinebot: missing first-party venue identity");
    const key = JSON.stringify([
      plainText(address.addressLocality),
      plainText(address.streetAddress) ?? plainText(location.name),
    ]);
    if (venueKey && venueKey !== key)
      throw new Error("Cinebot: mapping contains multiple venues");
    venueKey = key;
    const providerFilmId = `${mapping}:${filmId}`;
    const evidence = { tmdbId: Number(tmdbId) };
    const previous = movies.get(providerFilmId);
    if (
      previous &&
      (previous.name !== name || previous.evidence?.tmdbId !== evidence.tmdbId)
    )
      throw new Error("Cinebot: conflicting native film");
    const sourceMetadata = {
      sourceUrl,
      fetchedAt,
      mapping,
      filmId,
      eventUrl: bookingUrl,
      location,
    };
    movies.set(providerFilmId, {
      cinemaId,
      provider: PROVIDER,
      providerFilmId,
      name,
      evidence,
      sourceMetadata: {
        ...sourceMetadata,
        fallback: { posterUrl: poster.href },
      },
    });
    // Withdrawn/cancelled/postponed events are not active showings.
    if (event.eventStatus !== "https://schema.org/EventScheduled") continue;
    showings.push({
      cinemaId,
      provider: PROVIDER,
      providerFilmId,
      providerSessionId: `${mapping}:${sessionId}`,
      movieName: name,
      evidence,
      dateTime: new Date(event.startDate),
      bookingUrl,
      showingAdditionalData: [],
      sourceMetadata: {
        ...sourceMetadata,
        sessionId,
        // Do not infer seats, sellouts or prices from an Offer / ticket icon.
        booking: {},
      },
    });
  }
  if (!showings.length)
    throw new Error("Cinebot: no safely identified scheduled film sessions");
  // The public programme is a limited date view and unidentifiable films are
  // deliberately excluded. Never authorize withdrawal or claim completeness.
  return { provider: PROVIDER, movies: [...movies.values()], showings };
};
