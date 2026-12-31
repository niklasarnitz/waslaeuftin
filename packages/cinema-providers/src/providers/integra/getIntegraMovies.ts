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
    "basbio",
    "biffen-odder",
    "biohuset",
    "cinema4",
    "driveinbio",
    "formatbio",
    "gillelejebio",
    "haarbybio",
    "hadstenbio",
    "hadsundbio",
    "heliosbio",
    "hjallerup-kino",
    "holstebro",
    "hundestedkino",
    "ikastbio",
    "kerteminde-kino",
    "kino-kalundborg",
    "kulturbiografen",
    "morkovkino",
    "palads-teatret",
    "pandrupkino",
    "paradisbio",
    "parkbio",
    "roeddingbio",
    "ronnebio",
    "storebjorn",
    "toftlundbiograf",
    "valbykino",
    "vamdrupkino",
    "vardebio",
    "victoriateatret",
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
  const host =
    provider === "MovieHouse"
      ? `${slug}.moviehouse.dk`
      : slug === "holstebro"
        ? "holstebro.bigbio.dk"
        : slug === "cinema4"
          ? "www.cinema4.kcskive.dk"
          : `www.${slug}.dk`;
  const origin = `https://${host}`;
  const read = async (sourceUrl: string) => {
    const response = await request(sourceUrl, {
      headers: { Accept: "text/html" },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status !== 200)
      throw new Error(`Integra: programme HTTP ${response.status}`);
    return load(await response.text());
  };
  if (slug === "basbio" || slug === "victoriateatret") {
    const url = `${origin}/NextDaysProgramme.aspx?offset=0`;
    return parseLegacyProgramme(await read(url), cinemaId, slug, url);
  }
  const readDay = async (sourceUrl: string) => {
    const $ = await read(sourceUrl);
    if (
      $("#movieListByShowTime").length !== 1 ||
      $("#currentDateControl").length !== 1 ||
      $("#currentChoosenCategory").attr("value") !== "0"
    )
      throw new Error("Integra: unrecognised or filtered programme");
    return $;
  };
  const home = await readDay(`${origin}/`);
  const today = moment.tz(ZONE).format("YYYY-MM-DD");
  // On closed days the homepage names the next programme day, but only links
  // to films without session IDs. That day's own page has the sessions.
  const homeDate = home("#currentDateControl").attr("value");
  if (!homeDate || homeDate < today)
    throw new Error("Integra: stale homepage date");
  const dates = new Set<string>(
    provider === "MovieHouse" && homeDate === today ? [today] : [],
  );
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
  if (homeDate !== today && !dates.has(homeDate))
    throw new Error("Integra: unadvertised homepage date");
  if (![...dates].some((date) => date > today) || dates.size > 100)
    throw new Error("Integra: missing or excessive future dates");
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  const completeCinemaPrograms: NonNullable<
    ProviderCatalog["completeCinemaPrograms"]
  > = [];
  const fetchedAt = new Date().toISOString();
  const now = Date.now();
  for (const date of [...dates].sort()) {
    // Independent homepages mix future promotions with today's programme.
    const useHome =
      date === today && homeDate === today && provider === "MovieHouse";
    const sourceUrl = useHome
      ? `${origin}/`
      : `${origin}/next_day_programme_date/${date}`;
    const $ = useHome ? home : await readDay(sourceUrl);
    if ($("#currentDateControl").attr("value") !== date)
      throw new Error("Integra: programme date mismatch");
    // The same films may be repeated in alternate visual layouts. Read one
    // known layout and reject changed/missing markup instead of guessing.
    const sideBySide = slug === "holstebro";
    const layout = sideBySide ? ".sidebyside" : ".timeonside";
    const cards = $(`#movieListByShowTime ${layout} .film-wrap-item`);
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
      // These calendars also sell lectures, audio-only sessions and club
      // memberships without a film title. Some closures even have ticket IDs.
      if (slug === "cinema4" && /^Foredrag:/i.test(name)) continue;
      if (slug === "hadstenbio" && /^Musik i mørket - /i.test(name)) continue;
      if (
        slug === "biffen-odder" &&
        /^(?:Lukket |MGP \d{4} i Biffen|(?:B-Tween|Mini|Big|My) Bif$)| - Odder Teater$/i.test(
          name,
        )
      )
        continue;
      const href = card.find("a.filmLink").attr("href");
      const filmUrl = new URL(href || "", origin);
      const filmPath = sideBySide
        ? /^\/movie_details\/(\d+)$/
        : /^\/movie_details\/(\d+)_date=all_dage$/;
      const filmId = filmPath.exec(filmUrl.pathname)?.[1];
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
                posterUrl: card
                  .find("img")
                  .attr(sideBySide ? "src" : "data-src"),
                trailerUrl: card.find("[data-youtube]").attr("data-youtube"),
              },
              origin,
            ),
          },
        });
      const buttons = card.find(".btn-filmtime");
      if (sideBySide ? !buttons.length : !card.find(".filmtimes").length)
        throw new Error("Integra: missing film showtimes layout");
      for (const button of buttons.toArray()) {
        const control = $(button);
        if (
          slug === "biffen-odder" &&
          /^(?:Foredrag|Live musik|Koncert)$/i.test(control.attr("title") ?? "")
        )
          continue;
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
            sideBySide
              ? control.children("span").first().text().trim()
              : control.attr("data-hall-name"),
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
    // A validated page lists every session of its day. Days with nothing but
    // promotions are no evidence that existing sessions were withdrawn.
    if ([...showings.values()].some((s) => s.sourceMetadata?.date === date))
      completeCinemaPrograms.push({
        cinemaId,
        from: parseCopenhagenTime(`${date}T00:00:00`),
        to: parseCopenhagenTime(
          `${moment.utc(date).add(1, "day").format("YYYY-MM-DD")}T00:00:00`,
        ),
      });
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
    completeCinemaPrograms,
  };
};

// The ASP.NET sites serve every day in one page. Only the date picker has
// the year; join on the displayed day instead of guessing at New Year.
function parseLegacyProgramme(
  $: ReturnType<typeof load>,
  cinemaId: number,
  slug: string,
  sourceUrl: string,
): ProviderCatalog {
  const dates = new Map<string, string>();
  for (const link of $("#dateList a[onclick*='date=']").toArray()) {
    const key = $(link).text().trim().toLowerCase();
    const date = /[&?]date=(\d{4})(\d{2})(\d{2})'/.exec(
      $(link).attr("onclick")!,
    );
    if (!date || dates.has(key))
      throw new Error("Integra: invalid date selector");
    dates.set(key, `${date[1]}-${date[2]}-${date[3]}`);
  }
  const provider = "Integra";
  const fetchedAt = new Date().toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  for (const section of $("section.programmeList").toArray()) {
    const day = $(section)
      .children("header")
      .find("h1")
      .text()
      .trim()
      .toLowerCase();
    const date = dates.get(day);
    if (!date) throw new Error("Integra: unrecognised programme date");
    for (const node of $(section).children("article.four").toArray()) {
      const card = $(node);
      const name = card.find("h2").text().trim();
      const href = card
        .find("a[href^='MovieDetails.aspx?movieId=']")
        .attr("href");
      const filmId = /^MovieDetails\.aspx\?movieId=(\d+)$/.exec(
        href ?? "",
      )?.[1];
      if (!name || !href || !filmId)
        throw new Error("Integra: invalid film identity");
      // BAS also sells tickets for community events (category K) and
      // fireworks. Victoria lists lectures and stand-up in the same grid.
      if (
        /^(?:Krudt for kulturen|LOF i Victoria|Comedy i Victoria)\b/i.test(name)
      )
        continue;
      const filmUrl = new URL(href, sourceUrl).href;
      const sourceMetadata = { sourceUrl, filmUrl, fetchedAt };
      for (const button of card
        .find("input[onclick*='OrderMovieTicket']")
        .toArray()) {
        const control = $(button);
        if (
          slug === "basbio" &&
          control.siblings(".kategoriMark").text().trim() === "K"
        )
          continue;
        const id =
          /^location\.href='OrderMovieTicket\.aspx\?showId=(\d+)'$/.exec(
            control.attr("onclick")!,
          )?.[1];
        const time = control.attr("value");
        if (!id || !time || showings.has(id))
          throw new Error("Integra: invalid or duplicate ticket");
        const dateTime = parseCopenhagenTime(`${date}T${time}:00`);
        if (dateTime.getTime() < Date.now()) continue;
        const previous = movies.get(filmId);
        if (previous && previous.name !== name)
          throw new Error("Integra: conflicting film identity");
        const film = {
          cinemaId,
          provider,
          providerFilmId: filmId,
          sourceMetadata,
        };
        movies.set(filmId, { ...film, name });
        showings.set(id, {
          ...film,
          movieName: name,
          dateTime,
          providerSessionId: `${slug}:${id}`,
          bookingUrl: new URL(`OrderMovieTicket.aspx?showId=${id}`, sourceUrl)
            .href,
        });
      }
    }
  }
  if (!showings.size) throw new Error("Integra: empty programme");
  return {
    provider,
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
}
