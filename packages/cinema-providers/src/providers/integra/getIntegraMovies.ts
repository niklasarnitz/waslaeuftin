import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { parseCopenhagenTime } from "@waslaeuftin/cinema-providers/internal/providers/copenhagenTime";
import { movieFallback } from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const venues = {
  MovieHouse: new Set(["hellerup", "hjorring", "ringsted", "slagelse"]),
  Integra: new Set([
    "aarupbio",
    "aggerbio",
    "biohuset",
    "formatbio",
    "gillelejebio",
    "haarbybio",
    "hadsundbio",
    "heliosbio",
    "hundestedkino",
    "ikastbio",
    "kino-kalundborg",
    "kulturbiografen",
    "morkovkino",
    "pandrupkino",
    "paradisbio",
    "parkbio",
    "roeddingbio",
    "ronnebio",
    "toftlundbiograf",
    "valbykino",
    "vamdrupkino",
    "vardebio",
  ]),
};
const ZONE = "Europe/Copenhagen";
type Request = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "status" | "text">>;

/** Only public programme GETs; never follow booking links or execute scripts. */
export const getIntegraMovies = async (
  provider: keyof typeof venues,
  cinemaId: number,
  slug: string,
  request: Request = fetch,
): Promise<ProviderCatalog> => {
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    !venues[provider].has(slug)
  )
    throw new Error("Integra: invalid cinema configuration");
  const origin =
    provider === "MovieHouse"
      ? `https://${slug}.moviehouse.dk`
      : `https://www.${slug}.dk`;
  const read = async (sourceUrl: string) => {
    const response = await request(sourceUrl, {
      headers: { Accept: "text/html" },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status !== 200)
      throw new Error(`Integra: programme HTTP ${response.status}`);
    const $ = load(await response.text());
    if (
      $("#movieListByShowTime").length !== 1 ||
      $("#currentDateControl").length !== 1 ||
      $("#currentChoosenCategory").attr("value") !== "0"
    )
      throw new Error("Integra: unrecognised or filtered programme");
    return $;
  };
  const home = await read(`${origin}/`);
  const today = moment.tz(ZONE).format("YYYY-MM-DD");
  if (home("#currentDateControl").attr("value") !== today)
    throw new Error("Integra: stale homepage date");
  const dates = new Set<string>(provider === "MovieHouse" ? [today] : []);
  for (const node of home(
    "[data-is-all-days='false'][data-is-date]",
  ).toArray()) {
    const date = home(node).attr("data-is-date")!;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
      throw new Error("Integra: invalid programme date");
    parseCopenhagenTime(`${date}T00:00:00`);
    if (
      date < today ||
      date > moment.tz(ZONE).add(2, "years").format("YYYY-MM-DD")
    )
      throw new Error("Integra: stale or unbounded programme date");
    dates.add(date);
  }
  if (![...dates].some((date) => date > today) || dates.size > 100)
    throw new Error("Integra: missing or excessive future dates");
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  const fetchedAt = new Date().toISOString();
  const now = Date.now();
  for (const date of [...dates].sort()) {
    // Independent homepages mix future promotions with today's programme.
    const useHome = date === today && provider === "MovieHouse";
    const sourceUrl = useHome
      ? `${origin}/`
      : `${origin}/next_day_programme_date/${date}`;
    const $ = useHome ? home : await read(sourceUrl);
    if ($("#currentDateControl").attr("value") !== date)
      throw new Error("Integra: programme date mismatch");
    // The same films may be repeated in alternate visual layouts. Read one
    // known layout and reject changed/missing markup instead of guessing.
    const cards = $("#movieListByShowTime .timeonside .film-wrap-item");
    const count = $("#movieListByShowTime input[name='TotalMoviesCount']").attr(
      "value",
    );
    if (
      !count ||
      !/^\d+$/.test(count) ||
      // Independents can split one film into separate subtitled and
      // unsubtitled cards with distinct film IDs and booking links.
      Number(count) > cards.length ||
      (provider === "MovieHouse" && Number(count) !== cards.length) ||
      !cards.length
    )
      throw new Error("Integra: incomplete or empty programme layout");
    for (const node of cards.toArray()) {
      const card = $(node);
      const name = card.find("h5").text().replace(/\s+/g, " ").trim();
      const href = card.find("a.filmLink").attr("href");
      const filmUrl = new URL(href || "", origin);
      const filmId = /^\/movie_details\/(\d+)_date=all_dage$/.exec(
        filmUrl.pathname,
      )?.[1];
      if (
        !name ||
        !href ||
        !filmId ||
        filmUrl.origin !== origin ||
        filmUrl.username ||
        filmUrl.password ||
        filmUrl.search ||
        filmUrl.hash
      )
        throw new Error("Integra: invalid film identity");
      const previous = movies.get(filmId);
      if (previous && previous.name !== name)
        throw new Error("Integra: conflicting film identity");
      if (!previous)
        movies.set(filmId, {
          cinemaId,
          provider,
          providerFilmId: filmId,
          name,
          sourceMetadata: {
            sourceUrl,
            fetchedAt,
            filmUrl: filmUrl.href,
            fallback: movieFallback(
              {
                posterUrl: card.find("img").attr("data-src"),
                trailerUrl: card.find("[data-youtube]").attr("data-youtube"),
              },
              origin,
            ),
          },
        });
      const buttons = card.find(".btn-filmtime");
      if (!card.find(".filmtimes").length)
        throw new Error("Integra: missing film showtimes layout");
      for (const button of buttons.toArray()) {
        const control = $(button);
        const booking = control.closest("a").attr("href");
        // The daily grid also advertises later films/events with a "Fra ..."
        // or event label linking to film details, not to a native session.
        if (booking) {
          const promo = new URL(booking, origin);
          if (
            promo.origin === origin &&
            !promo.username &&
            !promo.password &&
            new RegExp(
              `^/movie_details/${filmId}_date=\\d{4}-\\d{2}-\\d{2}$`,
            ).test(promo.pathname) &&
            !promo.search &&
            !promo.hash
          )
            continue;
        }
        const label = control.clone();
        label.children().remove();
        const labelText = label.text().trim();
        const time = control.hasClass("specialevent")
          ? /(?:^|\s)(\d{2}:\d{2})$/.exec(labelText)?.[1]
          : labelText;
        if (!time || !/^\d{2}:\d{2}$/.test(time))
          throw new Error("Integra: invalid showing time");
        const dateTime = parseCopenhagenTime(`${date}T${time}:00`);
        // Expired buttons lose their native IDs. Future disabled/unidentified
        // sessions must not silently turn a partial response into a success.
        if (
          !booking &&
          control.hasClass("inactive") &&
          dateTime.valueOf() < now
        )
          continue;
        const bookingUrl = new URL(booking || "", origin);
        const id = /^\/order_movie_ticket\/(\d+)$/.exec(
          bookingUrl.pathname,
        )?.[1];
        if (
          !booking ||
          !id ||
          bookingUrl.origin !== origin ||
          bookingUrl.username ||
          bookingUrl.password ||
          bookingUrl.hash
        )
          throw new Error("Integra: invalid or missing booking identity");
        const showing = {
          cinemaId,
          provider,
          providerFilmId: filmId,
          providerSessionId: `${slug}:${id}`,
          movieName: name,
          dateTime,
          bookingUrl: bookingUrl.href,
          showingAdditionalData: [
            control.attr("data-hall-name"),
            control.attr("title"),
          ].filter((value): value is string => !!value),
          sourceMetadata: {
            sourceUrl,
            fetchedAt,
            filmUrl: filmUrl.href,
            date,
            timezone: ZONE,
          },
        };
        const existing = showings.get(id);
        if (existing && JSON.stringify(existing) !== JSON.stringify(showing))
          throw new Error("Integra: conflicting session identity");
        showings.set(id, showing);
      }
    }
  }
  if (!showings.size) throw new Error("Integra: empty programme");
  const filmIds = new Set(
    [...showings.values()].map((showing) => showing.providerFilmId),
  );
  return {
    provider,
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()].filter((movie) =>
      filmIds.has(movie.providerFilmId),
    ),
    showings: [...showings.values()],
    // The advertised sparse dates are not proof of a complete programme.
    // In particular, do not withdraw disabled/unidentified or unseen sessions.
  };
};
