import { setTimeout } from "node:timers/promises";
import { load } from "cheerio";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { parseCopenhagenTime } from "@waslaeuftin/cinema-providers/internal/providers/copenhagenTime";

const ORIGIN = "https://www.nfbio.dk";
const ZONE = "Europe/Copenhagen";
const MAX_FILMS = 64;
interface CityProgramme {
  movies: Omit<ProviderCatalog["movies"][number], "cinemaId">[];
  showings: ProviderCatalog["showings"];
}
type Request = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "status" | "text">>;

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("NordiskFilm: invalid Drupal settings");
  return value as Record<string, unknown>;
};
const clean = (value: string) => value.replace(/\s+/g, " ").trim();

/** Mapping is the public city slug plus the Drupal cinema node ID, e.g. aarhus:925.
 * Only public HTML is fetched, sequentially and without visiting booking links.
 * The landing page and film carousels are not proven exhaustive: no withdrawals.
 */
export const getNordiskFilmMovies = async (
  cinemaId: number,
  mapping: string,
  request: Request = fetch,
  cities = new Map<string, Promise<CityProgramme>>(),
): Promise<ProviderCatalog> => {
  const match = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*):([1-9]\d*)$/.exec(mapping);
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    !match ||
    !Number.isSafeInteger(Number(match[2]))
  )
    throw new Error("NordiskFilm: invalid cinema configuration");
  const city = match[1]!;
  const venue = Number(match[2]);
  // The same pages list all 11 Copenhagen venues. Share them within one run.
  const pending = cities.get(city) ?? fetchCity(city, request);
  cities.set(city, pending);
  const catalog = await pending;
  const showings = catalog.showings.filter((s) => s.cinemaId === venue);
  if (!showings.length) throw new Error("NordiskFilm: empty venue programme");
  const ids = new Set(showings.map((s) => s.providerFilmId));
  return {
    provider: "NordiskFilm",
    fetchedCinemaIds: [cinemaId],
    movies: catalog.movies
      .filter((m) => ids.has(m.providerFilmId))
      .map((m) => ({
        ...m,
        cinemaId,
        sourceMetadata: { ...m.sourceMetadata, venueId: String(venue) },
      })),
    showings: showings.map((s) => ({ ...s, cinemaId })),
  };
};

const fetchCity = async (
  city: string,
  request: Request,
): Promise<CityProgramme> => {
  const sourceUrl = `${ORIGIN}/?city=${city}`;
  let requests = 0;
  const page = async (url: string) => {
    if (requests >= MAX_FILMS + 1)
      throw new Error("NordiskFilm: request limit exceeded");
    if (requests++) await setTimeout(100);
    const response = await request(url, {
      headers: { Accept: "text/html" },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status !== 200)
      throw new Error(`NordiskFilm: HTTP ${response.status}`);
    const html = await response.text();
    if (html.length > 12_000_000)
      throw new Error("NordiskFilm: oversized page");
    const $ = load(html);
    const scripts = $('script[data-drupal-selector="drupal-settings-json"]');
    if (scripts.length !== 1)
      throw new Error("NordiskFilm: missing or ambiguous Drupal settings");
    const settings = record(JSON.parse(scripts.text()));
    const path = record(settings.path);
    if (
      record(path.currentQuery).city !== city ||
      path.currentLanguage !== "da" ||
      path.currentPathIsAdmin !== false ||
      !$(`option[data-machine-name="${city}"]`).length
    )
      throw new Error("NordiskFilm: wrong city or unrecognized page");
    return { $, path };
  };
  const { $, path } = await page(sourceUrl);
  if (path.isFront !== true)
    throw new Error("NordiskFilm: unrecognized landing page");
  const filmUrls = new Set<string>();
  for (const link of $('a[href*="/film/"]').toArray()) {
    const url = new URL($(link).attr("href")!, ORIGIN);
    if (
      url.origin !== ORIGIN ||
      url.username ||
      url.password ||
      !/^\/film\/[a-z0-9-]+$/.test(url.pathname) ||
      url.searchParams.get("city") !== city ||
      [...url.searchParams.keys()].some((key) => key !== "city") ||
      url.searchParams.getAll("city").length !== 1
    )
      throw new Error("NordiskFilm: invalid film URL");
    url.hash = "";
    filmUrls.add(url.href);
  }
  if (!filmUrls.size || filmUrls.size > MAX_FILMS)
    throw new Error("NordiskFilm: empty or unbounded film listing");
  const fetchedAt = new Date().toISOString();
  const now = Date.now();
  const movies = new Map<string, CityProgramme["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  for (const filmUrl of filmUrls) {
    const { $, path } = await page(filmUrl);
    const article = $("article.node--type-movie");
    const title = article.find("h1");
    const name = clean(title.text());
    const filmId =
      typeof path.currentPath === "string"
        ? /^node\/([1-9]\d*)$/.exec(path.currentPath)?.[1]
        : undefined;
    if (article.length !== 1 || title.length !== 1 || !name || !filmId)
      throw new Error("NordiskFilm: invalid film identity");
    let hasShowing = false;
    for (const node of article.find('a[href*="/screening/"]').toArray()) {
      const link = $(node);
      const url = new URL(link.attr("href")!, ORIGIN);
      const session =
        /^\/screening\/([1-9]\d*)\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(
          url.pathname,
        );
      if (
        url.origin !== ORIGIN ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !session ||
        link.closest(".cinema-shows-wrapper").attr("data-cinema-nid") !==
          session[1]
      )
        throw new Error("NordiskFilm: invalid screening URL or venue");
      const venue = session[1]!;
      const dates = link.closest(".slide__content").children("time[datetime]");
      const date = dates.attr("datetime");
      const time = clean(link.find(".time").text());
      const room = clean(link.find(".room").text());
      const version = clean(link.find(".version").text());
      if (
        dates.length !== 1 ||
        !date ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !/^\d{2}\.\d{2}$/.test(time) ||
        !room ||
        // Surprise screenings explicitly leave version/language unspecified.
        link.find(".version").length !== 1
      )
        throw new Error(
          "NordiskFilm: missing screening date, time, room or version",
        );
      const dateTime = parseCopenhagenTime(
        `${date}T${time.replace(".", ":")}:00`,
      );
      const providerSessionId = `${venue}:${session[2]}`;
      const showing = {
        cinemaId: Number(venue),
        provider: "NordiskFilm",
        providerFilmId: filmId,
        providerSessionId,
        movieName: name,
        dateTime,
        bookingUrl: url.href,
        showingAdditionalData: [
          room,
          ...version.split(",").map(clean).filter(Boolean),
        ],
        sourceMetadata: {
          sourceUrl,
          filmUrl,
          fetchedAt,
          city,
          venueId: venue,
          timezone: ZONE,
          room,
          version,
        },
      };
      const existing = showings.get(providerSessionId);
      if (existing) {
        // Event and ordinary carousels repeat the same UUID, sometimes with
        // extra explicit event tags. Accept a strict enrichment, not conflicting
        // language/format sets or a change to the film, room or wall-clock time.
        const previousTags = existing.showingAdditionalData ?? [];
        const nextTags = showing.showingAdditionalData;
        const previousSubset = previousTags.every((tag) =>
          nextTags.includes(tag),
        );
        const nextSubset = nextTags.every((tag) => previousTags.includes(tag));
        if (
          existing.providerFilmId !== filmId ||
          existing.movieName !== name ||
          existing.dateTime.valueOf() !== dateTime.valueOf() ||
          existing.sourceMetadata?.room !== room ||
          existing.bookingUrl !== showing.bookingUrl ||
          (!previousSubset && !nextSubset)
        )
          throw new Error(
            `NordiskFilm: conflicting screening ${providerSessionId}`,
          );
        if (nextSubset) {
          hasShowing = true;
          continue;
        }
      }
      if (dateTime.valueOf() < now) continue;
      showings.set(providerSessionId, showing);
      hasShowing = true;
    }
    if (hasShowing) {
      const existing = movies.get(filmId);
      if (existing && existing.name !== name)
        throw new Error(`NordiskFilm: conflicting film ${filmId}`);
      movies.set(filmId, {
        name,
        provider: "NordiskFilm",
        providerFilmId: filmId,
        sourceMetadata: { sourceUrl, filmUrl, fetchedAt, city },
      });
    }
  }
  return {
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
};
