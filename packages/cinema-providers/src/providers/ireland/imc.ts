import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { dublinTime } from "@waslaeuftin/cinema-providers/internal/providers/ireland/dublinTime";

// Republic of Ireland locations advertised by imc.ie (not the Northern sites).
const VENUES = new Set([
  "athlone",
  "ballina",
  "carlow",
  "clonmel",
  "dun-laoghaire",
  "dundalk",
  "galway-headford-road",
  "galway-oranmore",
  "kilkenny-barrack-street",
  "mullingar",
  "santry",
  "savoy",
  "thurles",
  "tullamore",
]);
type Request = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "status" | "text">>;

const PUBLIC_TAGS: Record<string, string> = {
  f_2D: "2D",
  f_3D: "3D",
  "f_screen-galactic": "Galactic Screen",
  "f_seating-lux": "LUXX Seats",
  f_kidsclub: "Kids Club",
  f_soholounge: "Soho Lounge",
};

/** Follow advertised dated and advance pages. All results remain upsert-only. */
export async function getImcMovies(
  cinemaId: number,
  slug: string,
  request: Request = fetch,
): Promise<ProviderCatalog> {
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0 || !VENUES.has(slug))
    throw new Error("IMC: invalid cinema configuration");
  const todayUrl = `https://imc.ie/film-times/${slug}/today/`;
  const advanceUrl = `https://imc.ie/advance-bookings/${slug}/`;
  const today = moment.tz("Europe/Dublin").format("YYYY-MM-DD");
  const pages = new Map([[today, todayUrl]]);
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  const fetchedAt = new Date().toISOString();
  const datedLink = (href: string | undefined) => {
    const url = new URL(href ?? "", todayUrl);
    const match = /^\/film-times\/([a-z-]+)\/(\d{2})-(\d{2})-(\d{4})\/?$/.exec(
      url.pathname,
    );
    if (
      url.origin !== "https://imc.ie" ||
      url.username ||
      url.password ||
      url.search ||
      (url.hash && url.hash !== "#dateD") ||
      match?.[1] !== slug
    )
      throw new Error("IMC: invalid dated programme link");
    const day = `${match[4]}-${match[3]}-${match[2]}`;
    dublinTime(`${day}T00:00:00`);
    return {
      day,
      url: `https://imc.ie/film-times/${slug}/${match[2]}-${match[3]}-${match[4]}/`,
    };
  };
  for (const [expectedDay, sourceUrl] of pages) {
    const advance = sourceUrl === advanceUrl;
    // Advance pages are optional supplements, never replacement coverage.
    let body: string;
    try {
      const response = await request(sourceUrl, {
        headers: { Accept: "text/html" },
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
      if (response.status !== 200) {
        if (advance) continue;
        throw new Error(`IMC: programme HTTP ${response.status}`);
      }
      body = await response.text();
    } catch (error) {
      if (advance) continue;
      throw error;
    }
    const $ = load(body);
    const selected = $("a.date-card-link.active");
    if (advance && $("#movie-results-container .film_card").length === 0)
      continue;
    if (
      !advance &&
      (selected.length !== 1 || $("#movie-results-container").length !== 1)
    )
      throw new Error("IMC: missing programme date");
    const day = advance ? expectedDay : datedLink(selected.attr("href")).day;
    if (day !== expectedDay) throw new Error("IMC: unexpected programme date");
    if (sourceUrl === todayUrl) {
      $("a.date-card-link").each((_, node) => {
        if ($(node).hasClass("advance-link")) {
          const url = new URL($(node).attr("href") ?? "", todayUrl);
          // Multiword venues are advertised with spaces, unlike dated links.
          if (
            url.origin !== "https://imc.ie" ||
            url.username ||
            url.password ||
            url.search ||
            url.hash ||
            decodeURIComponent(url.pathname)
              .replaceAll(" ", "-")
              .replace(/\/$/, "") !==
              advanceUrl.replace("https://imc.ie", "").replace(/\/$/, "")
          )
            throw new Error("IMC: invalid advance programme link");
          pages.set("advance", advanceUrl);
          return;
        }
        const link = datedLink($(node).attr("href"));
        if (
          link.day < today ||
          moment.utc(link.day).diff(moment.utc(today), "days") > 31
        )
          throw new Error("IMC: invalid programme date range");
        if (!pages.has(link.day)) pages.set(link.day, link.url);
      });
    }
    $("#movie-results-container .film_card").each((_, node) => {
      const card = $(node);
      const name = card.find("h2").first().text().trim();
      const trailerId = card
        .find("[id^='trailer']")
        .attr("id")
        ?.match(/^trailer(\d+)$/)?.[1];
      // Trailer markup is absent for films without a trailer. The same native
      // film identity is also the numeric poster filename.
      const posterId = card
        .find("img.poster_image")
        .attr("src")
        ?.match(
          /^https:\/\/media\.imc\.ie\/wp-content\/uploads\/posters\/(\d+)\.[a-z]+$/,
        )?.[1];
      if (trailerId && posterId && trailerId !== posterId)
        throw new Error("IMC: conflicting film identity");
      const filmId = trailerId ?? posterId;
      if (!name || !filmId) throw new Error("IMC: missing film identity");
      const runtime = /Runtime:\s*(\d+) minutes/.exec(
        card.find(".film_card_details").text(),
      );
      const evidence = runtime
        ? { runtimeMinutes: Number(runtime[1]) }
        : undefined;
      const movie = {
        cinemaId,
        provider: "IMC",
        providerFilmId: filmId,
        name,
        evidence,
        sourceMetadata: { sourceUrl, fetchedAt },
      };
      const existingMovie = movies.get(filmId);
      if (
        existingMovie &&
        (existingMovie.name !== movie.name ||
          JSON.stringify(existingMovie.evidence) !==
            JSON.stringify(movie.evidence))
      )
        throw new Error("IMC: conflicting film");
      if (!existingMovie) movies.set(filmId, movie);
      card.find(".film_card_times a.times_button").each((_, link) => {
        const button = $(link);
        let showingDay = day;
        if (advance) {
          const heading = button.prevAll("h3").first().text().trim();
          // The public advance view omits years. Choose the next occurrence,
          // not the current calendar year (December programmes include January).
          const year = Number(today.slice(0, 4));
          const candidate = [year, year + 1]
            .map((value) =>
              moment.utc(`${heading} ${value}`, "ddd D MMMM YYYY", "en", true),
            )
            .find(
              (value) => value.isValid() && value.format("YYYY-MM-DD") >= today,
            );
          if (!candidate)
            throw new Error("IMC: invalid advance performance date");
          showingDay = candidate.format("YYYY-MM-DD");
        }
        const url = new URL(button.attr("href")?.trim() ?? "", sourceUrl);
        const sessionId = url.searchParams.get("perf");
        const time = button.text().trim();
        if (
          url.origin !== "https://booking.imc.ie" ||
          url.pathname !== "/booking/" ||
          url.username ||
          url.password ||
          url.hash ||
          url.searchParams.get("cinema") !== slug.replaceAll("-", "") ||
          url.searchParams.get("stage") !== "tickets" ||
          !sessionId ||
          !/^\d+$/.test(sessionId) ||
          !/^\d{2}:\d{2}$/.test(time)
        )
          throw new Error("IMC: invalid performance");
        const showing = {
          cinemaId,
          provider: "IMC",
          providerFilmId: filmId,
          providerSessionId: `${slug}:${sessionId}`,
          movieName: name,
          evidence,
          dateTime: dublinTime(`${showingDay}T${time}:00`),
          bookingUrl: url.href,
          showingAdditionalData: [
            ...new Set(
              (button.attr("class") ?? "")
                .split(/\s+/)
                .flatMap((tag) =>
                  Object.hasOwn(PUBLIC_TAGS, tag) ? [PUBLIC_TAGS[tag]!] : [],
                ),
            ),
          ].sort(),
          sourceMetadata: { sourceUrl, fetchedAt, timezone: "Europe/Dublin" },
        };
        const existing = showings.get(sessionId);
        if (
          existing &&
          JSON.stringify({ ...existing, sourceMetadata: undefined }) !==
            JSON.stringify({ ...showing, sourceMetadata: undefined })
        )
          throw new Error("IMC: conflicting session");
        if (!existing) showings.set(sessionId, showing);
      });
    });
  }
  if (!showings.size) throw new Error("IMC: empty or unrecognised programme");
  return {
    provider: "IMC",
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()].filter((movie) =>
      [...showings.values()].some(
        (show) => show.providerFilmId === movie.providerFilmId,
      ),
    ),
    showings: [...showings.values()],
  };
}
