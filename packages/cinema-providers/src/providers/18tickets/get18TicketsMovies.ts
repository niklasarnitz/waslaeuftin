import { load } from "cheerio";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  describeFailedResponse,
  fetchTextWithBun,
} from "@waslaeuftin/cinema-providers/internal/fetchText";
import {
  creditNames,
  movieFallback,
  plainText,
  youtubeId,
} from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const PROVIDER = "18tickets";
// These venue pages also publish film and checkout links on their own domains.
const venueOrigins = new Map([
  ["astoria.anzioastoria", "https://astoria.anzioastoria.cinemadianzio.it"],
  ["lacittadelcinema", "https://lacittadelcinema.lacittadelcinema.it"],
  ["plaza.plazanapoli", "https://plaza.plazanapoli.multisalaplaza.it"],
]);
const clean = (text: string) => text.replace(/\s+/g, " ").trim();

/** A venue subdomain, not a URL or a circuit-wide mapping (e.g. eurcine.ccroma). */
export const get18TicketsMovies = async (
  cinemaId: number,
  mapping: string,
  request: typeof fetchTextWithBun = fetchTextWithBun,
): Promise<ProviderCatalog> => {
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    mapping.length > 120 ||
    mapping.split(".").some((label) => label.length > 63) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(
      mapping,
    ) ||
    mapping.endsWith(".it") ||
    mapping.endsWith(".18tickets")
  )
    throw new Error("18tickets: invalid cinema or subdomain mapping");

  const origin = `https://${mapping}.18tickets.it`;
  const sourceUrl = `${origin}/`;
  // The live service returns a 202 challenge for Accept: text/html, including
  // through curl; its ordinary wildcard request serves the public programme.
  const response = await request(sourceUrl, { Accept: "*/*" });
  if (response.status !== 200)
    throw new Error(`18tickets: ${describeFailedResponse(response)}`);
  const $ = load(response.body);
  const fetchedAt = new Date().toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const sessions = new Map<string, ProviderCatalog["showings"][number]>();

  const scopedUrl = (href: string | undefined, kind: "film" | "session") => {
    if (!href) throw new Error("18tickets: missing native link");
    let url: URL;
    try {
      url = new URL(href, sourceUrl);
    } catch {
      throw new Error("18tickets: malformed native link");
    }
    // Circuit landing pages contain several venues. Never assign a sibling
    // venue's sessions to this cinema, even when they share the same film ID.
    if (url.username || url.password) return;
    if (
      kind === "film" &&
      mapping === "lacittadelcinema" &&
      [
        "https://lacittadelcinema.it",
        "https://www.lacittadelcinema.it",
      ].includes(url.origin)
    )
      return url;
    if (url.origin !== origin && url.origin !== venueOrigins.get(mapping))
      return;
    return url;
  };

  for (const element of $(".movie--preview").toArray()) {
    const card = $(element);
    const title = card.find("h6 .movie__title, h5 .movie__title").first();
    const filmUrl = scopedUrl(title.attr("href"), "film");
    if (!filmUrl) continue;
    const filmId = /^\/film\/([1-9]\d*)\/?$/.exec(filmUrl.pathname)?.[1];
    const name = clean(title.text());
    if (!filmId || !name)
      throw new Error("18tickets: missing native film identity");
    const providerFilmId = `${mapping}:${filmId}`;
    const options: Record<string, string> = {};
    for (const option of card.find(".movie__option").toArray()) {
      const paragraph = $(option).clone();
      const label = clean(paragraph.find("strong").text())
        .replace(/:$/, "")
        .toLowerCase();
      paragraph.find("strong").remove();
      options[label] = clean(paragraph.text());
    }
    const director = plainText(options.regia ?? options.director);
    // Homepage credits are often truncated mid-name; never turn that suffix
    // into a person or guess the missing portion of the cast.
    const cast = creditNames(options.con ?? options.with)?.filter(
      (person) => !/\.{2,}|…/.test(person),
    );
    const trailerUrl = card.find("a.trailer-sample").attr("href");
    const trailerId = youtubeId(trailerUrl);
    const year = options.anno ?? options.year;
    const runtime = /^(?:Durata:\s*)?(\d+)\s*min$/i.exec(
      clean(card.find(".movie__time").first().text()),
    )?.[1];
    const evidence = {
      ...(director && !/\.{2,}|…/.test(director) ? { director } : {}),
      ...(cast?.length ? { cast } : {}),
      ...(year && /^(18|19|20)\d{2}$/.test(year)
        ? { productionYear: Number(year) }
        : {}),
      ...(runtime && Number(runtime) > 0
        ? { runtimeMinutes: Number(runtime) }
        : {}),
      ...(trailerId ? { youtubeTrailerIds: [trailerId] } : {}),
    };
    const language = options.lingua ?? options.language;
    let hasScopedSession = false;
    for (const anchor of card.find("a[data-time]").toArray()) {
      const link = $(anchor);
      const url = scopedUrl(link.attr("href"), "session");
      if (!url) continue;
      const match = /^\/film\/([1-9]\d*)\/([a-zA-Z0-9-]+)$/.exec(url.pathname);
      if (match?.[1] !== filmId)
        throw new Error("18tickets: session does not match native film");
      const epoch = link.attr("data-time") ?? "";
      // 18tickets supplies milliseconds since the Unix epoch. Do not parse the
      // displayed Italian date/time, which loses the DST offset.
      if (!/^\d{13}$/.test(epoch) || !Number.isSafeInteger(Number(epoch)))
        throw new Error("18tickets: invalid epoch milliseconds");
      const dateTime = new Date(Number(epoch));
      if (!Number.isFinite(dateTime.getTime()))
        throw new Error("18tickets: invalid session time");
      const providerSessionId = `${mapping}:${match[2]!}`;
      const description = clean(link.text()).replace(/^\d{1,2}:\d{2}\s*/, "");
      const showing = {
        cinemaId,
        movieName: name,
        provider: PROVIDER,
        providerFilmId,
        providerSessionId,
        dateTime,
        bookingUrl: url.href,
        evidence,
        showingAdditionalData: [language, description].filter(
          (value): value is string => !!value,
        ),
        sourceMetadata: {
          sourceUrl,
          fetchedAt,
          mapping,
          filmId,
          sessionId: match[2],
          language,
          // A ticket icon or a booking link does not prove seat availability.
          booking: {},
        },
      };
      const previous = sessions.get(providerSessionId);
      if (previous && JSON.stringify(previous) !== JSON.stringify(showing))
        throw new Error("18tickets: conflicting native session");
      sessions.set(providerSessionId, showing);
      hasScopedSession = true;
    }
    if (hasScopedSession) {
      if (
        movies.has(providerFilmId) &&
        movies.get(providerFilmId)?.name !== name
      )
        throw new Error("18tickets: conflicting native film");
      movies.set(providerFilmId, {
        cinemaId,
        provider: PROVIDER,
        providerFilmId,
        name,
        evidence,
        sourceMetadata: {
          sourceUrl,
          fetchedAt,
          mapping,
          filmId,
          filmUrl: filmUrl.href,
          options,
          fallback: movieFallback(
            {
              posterUrl: card.find(".movie__images img").attr("src"),
              trailerUrl,
              genres: options.genere ?? options.genre,
              certification: options.età ?? options.age,
            },
            sourceUrl,
          ),
        },
      });
    }
  }
  if (!sessions.size)
    throw new Error("18tickets: empty, unrecognised or unscoped programme");
  // Homepage views may limit dates/times (and offer 'Programmazione Completa').
  // Observed sessions are useful, but never authorize replacement/deletion.
  return {
    provider: PROVIDER,
    movies: [...movies.values()],
    showings: [...sessions.values()],
  };
};

/**
 * A ticket's page shows all sessions of its film on that day, also those the
 * homepage omits. A withdrawn ticket's page falls back to another day.
 */
export const get18TicketsOnSale = async (
  mapping: string,
  providerFilmId: string,
  providerSessionId: string,
  request: typeof fetchTextWithBun = fetchTextWithBun,
): Promise<string[]> => {
  const prefix = `${mapping}:`;
  const filmId = providerFilmId.slice(prefix.length);
  const sessionId = providerSessionId.slice(prefix.length);
  if (
    !providerFilmId.startsWith(prefix) ||
    !providerSessionId.startsWith(prefix) ||
    !/^[1-9]\d*$/.test(filmId) ||
    !/^[a-zA-Z0-9-]+$/.test(sessionId)
  )
    throw new Error("18tickets: invalid ticket identity");
  const origin = venueOrigins.get(mapping) ?? `https://${mapping}.18tickets.it`;
  const response = await request(`${origin}/film/${filmId}/${sessionId}`, {
    Accept: "*/*",
  });
  if (response.status !== 200)
    throw new Error(`18tickets: ${describeFailedResponse(response)}`);
  const $ = load(response.body);
  const sessions = $(".film-projection[data-id]")
    .toArray()
    .map((element) => prefix + $(element).attr("data-id"));
  // Without any session, the page cannot prove that this one was withdrawn.
  if (!$("#film-identification").length || !sessions.length)
    throw new Error("18tickets: unrecognised ticket page");
  return sessions;
};
