import { load } from "cheerio";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { dublinTime } from "@waslaeuftin/cinema-providers/internal/providers/ireland/dublinTime";
import { movieFallback } from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const ORIGIN = "https://www.omniplex.ie";
// Republic of Ireland options in the public venue selector (not the UK sites).
const VENUES = new Set([
  "arklow",
  "ballinasloe",
  "carlow",
  "cork",
  "drogheda-scotch-hall",
  "balbriggan",
  "nutgrove",
  "dublin-rathmines",
  "dundalk",
  "galway",
  "killarney",
  "limerick",
  "longford",
  "monaghan",
  "mullingar",
  "nenagh",
  "roscommon",
  "shannon",
  "sligo",
  "tralee",
  "waterford",
  "wexford",
]);

/** Public GET listings only; never visit checkout or execute website scripts. */
export async function getOmniplexMovies(
  cinemaId: number,
  slug: string,
): Promise<ProviderCatalog> {
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0 || !VENUES.has(slug))
    throw new Error("Omniplex: invalid cinema configuration");
  const sourceUrl = `${ORIGIN}/cinema/showtimes/${slug}`;
  const readPage = async (url: string) => {
    const response = await fetch(url, {
      headers: { Accept: "text/html" },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status !== 200)
      throw new Error(`Omniplex: listings HTTP ${response.status}`);
    const $ = load(await response.text());
    if (
      !$(`optgroup[label='Rep. of Ireland'] option[id='${slug}'][selected]`)
        .length ||
      $("#searchFilterForm input[name='action']").attr("value") !==
        "processFilters"
    )
      throw new Error("Omniplex: unrecognised or wrong venue listing");
    return $;
  };
  const first = await readPage(sourceUrl);
  const dates = [
    ...new Set(
      first("#dateNav .date-nav-item[data-date]")
        .toArray()
        .map((node) => first(node).attr("data-date"))
        .filter((date): date is string => !!date && date !== "calendar"),
    ),
  ];
  if (!dates.length || dates.length > 14)
    throw new Error("Omniplex: missing or unbounded listing dates");
  for (const date of dates) dublinTime(`${date}T00:00:00`);
  const activeDate = first("#dateNav .date-nav-item.active").attr("data-date");
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  const fetchedAt = new Date().toISOString();
  for (const date of dates) {
    // filterDate alone is ignored. The site's GET form requires this action.
    const url = `${sourceUrl}?action=processFilters&filterDate=${date}`;
    const $ = date === activeDate ? first : await readPage(url);
    const active = $("#dateNav .date-nav-item.active");
    if (active.length !== 1 || active.attr("data-date") !== date)
      throw new Error("Omniplex: date switching did not select requested day");
    for (const node of $(".showTimeBox").toArray()) {
      const box = $(node);
      const anchor = box.closest("a[href]");
      const bookingUrl = new URL(anchor.attr("href") ?? "", ORIGIN);
      const sessionId = new RegExp(`^/booking/seats/${slug}/(\\d+)$`).exec(
        bookingUrl.pathname,
      )?.[1];
      if (
        bookingUrl.origin !== ORIGIN ||
        bookingUrl.username ||
        bookingUrl.password ||
        bookingUrl.search ||
        bookingUrl.hash ||
        !sessionId
      )
        throw new Error("Omniplex: invalid session booking link");
      const card = box
        .parents()
        .filter(
          (_, parent) => $(parent).find("a[href^='/cinema/movie/']").length > 0,
        )
        .first();
      const filmLink = card.find("a[href^='/cinema/movie/']").first();
      const name = filmLink.text().replace(/\s+/g, " ").trim();
      const filmId = card
        .find("img[data-eventcode]")
        .first()
        .attr("data-eventcode");
      const time = box.find(".topSection h4").first().text().trim();
      if (
        !name ||
        !filmId ||
        !/^\d+$/.test(filmId) ||
        !/^\d{2}:\d{2}$/.test(time)
      )
        throw new Error("Omniplex: missing film identity or time");
      const dateTime = dublinTime(`${date}T${time}:00`);
      const runtime = /(?:(\d+)hrs?\s*)?(\d+)min\b/.exec(
        card
          .find("p")
          .toArray()
          .map((item) => $(item).text())
          .join(" "),
      );
      const minutes = runtime
        ? Number(runtime[1] ?? 0) * 60 + Number(runtime[2])
        : 0;
      const evidence =
        minutes > 0 && minutes <= 1500
          ? { runtimeMinutes: minutes }
          : undefined;
      const filmUrl = new URL(filmLink.attr("href") ?? "", ORIGIN).href;
      const sourceMetadata = {
        sourceUrl: date === activeDate ? sourceUrl : url,
        fetchedAt,
        filmUrl,
        date,
        timezone: "Europe/Dublin",
      };
      const movie = {
        cinemaId,
        provider: "Omniplex",
        providerFilmId: filmId,
        name,
        evidence,
        sourceMetadata: {
          ...sourceMetadata,
          fallback: movieFallback(
            {
              overview: card.find(".synopsis-short").text(),
              posterUrl: card.find("img[data-eventcode]").first().attr("src"),
            },
            ORIGIN,
          ),
        },
      };
      if (movies.has(filmId) && movies.get(filmId)?.name !== name)
        throw new Error(`Omniplex: conflicting film ${filmId}`);
      movies.set(filmId, movie);
      const showing = {
        cinemaId,
        provider: "Omniplex",
        providerFilmId: filmId,
        providerSessionId: `${slug}:${sessionId}`,
        movieName: name,
        dateTime,
        bookingUrl: bookingUrl.href,
        evidence,
        showingAdditionalData: box
          .find(".bottomSection p, .bottomSection img[alt]")
          .toArray()
          .map((item) =>
            ($(item).attr("alt") ?? $(item).text()).replace(/\s+/g, " ").trim(),
          )
          .filter(Boolean),
        sourceMetadata,
      };
      const existing = showings.get(sessionId);
      if (existing && JSON.stringify(existing) !== JSON.stringify(showing))
        throw new Error(`Omniplex: conflicting session ${sessionId}`);
      showings.set(sessionId, showing);
    }
  }
  if (!showings.size)
    throw new Error("Omniplex: empty or unrecognised programme");
  // The site hides elapsed/unbookable sessions and exposes only advertised days.
  // Even successful pages cannot establish complete replacement coverage.
  return {
    provider: "Omniplex",
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
}
