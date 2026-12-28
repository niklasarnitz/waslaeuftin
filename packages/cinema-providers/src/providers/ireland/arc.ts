import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { dublinTime } from "@waslaeuftin/cinema-providers/internal/providers/ireland/dublinTime";

const VENUES: Record<string, string> = {
  cork: "gatecork.admit-one.eu",
  drogheda: "arccinema.admit-one.eu",
  ennis: "arcennis.admit-one.eu",
  mallow: "gatemallow.admit-one.eu",
  midleton: "midleton.admit-one.eu",
  navan: "arcnavan.admit-one.eu",
  wexford: "arcwexford.admit-one.eu",
};
type Request = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "status" | "text">>;

/** Homepage panels are a subset of the programme, never replacement coverage. */
export async function getArcMovies(
  cinemaId: number,
  slug: string,
  request: Request = fetch,
): Promise<ProviderCatalog> {
  const bookingHost = Object.hasOwn(VENUES, slug) ? VENUES[slug] : undefined;
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0 || !bookingHost)
    throw new Error("Arc: invalid cinema configuration");
  const sourceUrl = `https://${slug}.arccinema.ie/`;
  const response = await request(sourceUrl, {
    headers: { Accept: "text/html" },
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (response.status !== 200)
    throw new Error(`Arc: programme HTTP ${response.status}`);
  const $ = load(await response.text());
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  const fetchedAt = new Date().toISOString();
  $(".whatson_panel").each((_, node) => {
    const panel = $(node);
    const target = panel.attr("id")?.match(/^panel_(\d+)$/)?.[1];
    if (!target) throw new Error("Arc: missing date panel identity");
    const tab = $(`#scheduleTabs button[data-target='${target}']`);
    // Every panel has a Unix timestamp for local midnight, including advance
    // dates beyond the five visible navigation tabs (and across DST).
    const day = moment.unix(Number(target)).tz("Europe/Dublin");
    if (
      !day.isValid() ||
      day.format("HH:mm:ss") !== "00:00:00" ||
      tab.length > 1 ||
      (tab.length === 1 && tab.attr("data-picka") !== day.format("DD/MM/YYYY"))
    )
      throw new Error("Arc: invalid date panel");
    panel.find("a.btn-perf").each((_, link) => {
      const button = $(link);
      const card = button.closest(".grid-container-border");
      const title = card.find("h2 a[href^='/event/']").first();
      const name = title.text().trim();
      const filmId = title.attr("href")?.match(/^\/event\/(\d+)$/)?.[1];
      const url = new URL(button.attr("href") ?? "", sourceUrl);
      const sessionId = url.searchParams.get("perfCode");
      const time = button
        .text()
        .trim()
        .match(/(?:^|\s)(\d{2}:\d{2})\s*-/)?.[1];
      if (
        !filmId ||
        !name ||
        !time ||
        !sessionId ||
        !/^\d+$/.test(sessionId) ||
        url.protocol !== "https:" ||
        url.hostname !== bookingHost ||
        url.port ||
        url.username ||
        url.password ||
        url.hash ||
        url.pathname !== "/tickets/"
      )
        throw new Error("Arc: invalid film or performance");
      const runtime = /Running time:\s*(\d+) mins/.exec(card.text());
      const evidence = runtime
        ? { runtimeMinutes: Number(runtime[1]) }
        : undefined;
      const movie = {
        cinemaId,
        provider: "Arc",
        providerFilmId: filmId,
        name,
        evidence,
        sourceMetadata: {
          sourceUrl,
          fetchedAt,
          filmUrl: new URL(`/event/${filmId}`, sourceUrl).href,
        },
      };
      const existingMovie = movies.get(filmId);
      if (
        existingMovie &&
        JSON.stringify(existingMovie) !== JSON.stringify(movie)
      )
        throw new Error("Arc: conflicting film");
      movies.set(filmId, movie);
      const showing = {
        cinemaId,
        provider: "Arc",
        providerFilmId: filmId,
        providerSessionId: `${slug}:${url.hostname}:${sessionId}`,
        movieName: name,
        evidence,
        dateTime: dublinTime(`${day.format("YYYY-MM-DD")}T${time}:00`),
        bookingUrl: url.href,
        sourceMetadata: { sourceUrl, fetchedAt, timezone: "Europe/Dublin" },
      };
      const key = showing.providerSessionId;
      const existing = showings.get(key);
      if (existing && JSON.stringify(existing) !== JSON.stringify(showing))
        throw new Error("Arc: conflicting session");
      showings.set(key, showing);
    });
  });
  if (!showings.size) throw new Error("Arc: empty or unrecognised programme");
  return {
    provider: "Arc",
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
}
