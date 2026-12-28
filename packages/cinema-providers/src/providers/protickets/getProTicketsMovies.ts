import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  danishMonths,
  parseCopenhagenTime,
} from "@waslaeuftin/cinema-providers/internal/providers/copenhagenTime";

const calendars: Record<string, { sourceUrl: string; bookingHost: string }> = {
  kombi: {
    sourceUrl: "https://kombi.dk/ProTickets/php/ShowPerfs.php",
    bookingHost: "kombi.dk",
  },
  slotsbio: {
    sourceUrl: "https://slotsbio.dk/kalender",
    bookingHost: "slotsbio.dk",
  },
  aarsteaterbio: {
    sourceUrl: "https://aarsteaterbio.dk/ProTickets/php/ShowPerfs.php",
    bookingHost: "aarsteaterbio.dk",
  },
  kinorevuen: {
    sourceUrl: "https://kinorevuen.dk/forestillingskalender/",
    bookingHost: "billet.kinorevuen.dk",
  },
  "fotorama-hammel": {
    sourceUrl: "https://fotorama-hammel.dk/ProTickets/php/ShowPerfs.php",
    bookingHost: "fotorama-hammel.dk",
  },
  "kino-nibe": {
    // This is the calendar linked by the cinema, not an unfiltered feed.
    sourceUrl:
      "https://kino-nibe.dk/ProTickets/php/ShowPerfs.php?ShowTypeIDs=80,60,94",
    bookingHost: "kino-nibe.dk",
  },
};
const text = (value: string) => value.replace(/\s+/g, " ").trim();
const nativeId = (value: string | null) => {
  if (!value || !/^[1-9]\d*$/.test(value))
    throw new Error("ProTickets: invalid native ID");
  return value;
};
const danishDate = (value: string): string => {
  const match = /(?:d\.|den)\s+(\d{1,2})\.\s+(\p{L}+)(?:\s+(\d{4}))?/iu.exec(
    value,
  );
  const month = danishMonths.indexOf(match?.[2]?.toLowerCase() ?? "") + 1;
  if (!match || !month) throw new Error("ProTickets: invalid calendar date");
  return `${match[3] ?? ""}-${String(month).padStart(2, "0")}-${match[1]!.padStart(2, "0")}`;
};

/** Read only the six verified public calendars. Never visit a reservation page.
 * Calendar coverage is undocumented (and Nibe is filtered), so no replacement
 * window is asserted, including for an empty or partially published programme.
 */
export async function getProTicketsMovies(
  cinemaId: number,
  id: string,
): Promise<ProviderCatalog> {
  const config = Object.hasOwn(calendars, id) ? calendars[id] : undefined;
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0 || !config)
    throw new Error("ProTickets: invalid cinema configuration");
  const { sourceUrl, bookingHost } = config;
  const response = await fetch(sourceUrl, {
    headers: { Accept: "text/html" },
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (response.status !== 200)
    throw new Error(`ProTickets: calendar HTTP ${response.status}`);
  const $ = load(await response.text());
  const now = Date.now();
  const fetchedAt = new Date(now).toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const sessions = new Map<string, string>();
  const showings: ProviderCatalog["showings"] = [];
  const add = (
    name: string,
    date: string,
    time: string,
    href: string | undefined,
    filmId?: string,
    additional: string[] = [],
  ) => {
    name = text(name);
    const clock = /^(?:kl\.\s*)?([0-2]\d:[0-5]\d)$/i.exec(text(time));
    if (!name || !clock || !href)
      throw new Error("ProTickets: missing title, time or booking link");
    const start = parseCopenhagenTime(`${date}T${clock[1]}:00`);
    const booking = new URL(href, sourceUrl);
    if (
      booking.protocol !== "https:" ||
      booking.host !== bookingHost ||
      booking.username ||
      booking.password ||
      booking.pathname !== "/ProTickets/php/StartReservation.php" ||
      booking.searchParams.getAll("PerfID").length !== 1
    )
      throw new Error("ProTickets: untrusted booking link");
    const sessionId = nativeId(booking.searchParams.get("PerfID"));
    // Some layouts expose only a title, not a ShowID. Keep the whole title
    // as a fallback key; poster asset IDs are not proven film identities.
    const providerFilmId = filmId
      ? `${id}:show:${nativeId(filmId)}`
      : `${id}:title:${name}`;
    const fingerprint = JSON.stringify([
      providerFilmId,
      name,
      start.toISOString(),
      booking.href,
    ]);
    const previous = sessions.get(sessionId);
    if (previous && previous !== fingerprint)
      throw new Error("ProTickets: conflicting session identity");
    if (previous) return;
    sessions.set(sessionId, fingerprint);
    if (start.valueOf() <= now) return;
    const existing = movies.get(providerFilmId);
    if (existing && existing.name !== name)
      throw new Error("ProTickets: conflicting film identity");
    movies.set(providerFilmId, {
      cinemaId,
      provider: "ProTickets",
      providerFilmId,
      name,
      sourceMetadata: { sourceUrl, fetchedAt },
    });
    showings.push({
      cinemaId,
      provider: "ProTickets",
      providerFilmId,
      providerSessionId: `${id}:${sessionId}`,
      movieName: name,
      dateTime: start,
      bookingUrl: booking.href,
      showingAdditionalData: additional,
      sourceMetadata: {
        sourceUrl,
        fetchedAt,
        sessionId,
        timezone: "Europe/Copenhagen",
      },
    });
  };

  if (id === "kombi" || id === "fotorama-hammel") {
    if (!$(".calDateMain").length)
      throw new Error("ProTickets: unrecognised classic calendar");
    for (const day of $(".calDateMain").toArray()) {
      const date = danishDate(text($(day).find(".cal-ShowPerf-Date").text()));
      for (const card of $(day).find(".cal-ShowPerf-Show").toArray()) {
        const info = $(card).find('a[href*="ShowID="]').first().attr("href");
        if (!info) throw new Error("ProTickets: missing show identity");
        const filmId = nativeId(
          new URL(info, sourceUrl).searchParams.get("ShowID"),
        );
        for (const link of $(card).find('a[href*="PerfID="]').toArray()) {
          // The visible classic heading is truncated to 28 characters. The
          // tooltip carries the full title, room and availability on CR lines.
          const tooltip = ($(link).attr("title") ?? "").split(/[\r\n]+/);
          const name = tooltip[0] ?? "";
          add(
            name,
            date,
            $(link)
              .find(".cal-ShowPerf-Time")
              .clone()
              .children()
              .remove()
              .end()
              .text(),
            $(link).attr("href"),
            filmId,
            tooltip[1] ? [text(tooltip[1])] : [],
          );
        }
      }
    }
  } else if (id === "slotsbio") {
    if (!$(".day-row[id]").length)
      throw new Error("ProTickets: unrecognised Slotsbio calendar");
    for (const day of $(".day-row[id]").toArray()) {
      for (const card of $(day).find(".perf-item").toArray()) {
        const info = $(card).find('a[href*="ShowID="]').first().attr("href");
        if (!info) throw new Error("ProTickets: missing show identity");
        const filmId = nativeId(
          new URL(info, sourceUrl).searchParams.get("ShowID"),
        );
        for (const link of $(card).find('a[href*="PerfID="]').toArray())
          add(
            $(card).find(".showtitle").text(),
            $(day).attr("id")!,
            $(link).text(),
            $(link).attr("href"),
            filmId,
            [text($(card).find(".showTextType").text())].filter(Boolean),
          );
      }
    }
  } else if (id === "kinorevuen") {
    const days = $(".perfs > .weekday").toArray();
    const options = $("#calendarfilter-day option")
      .toArray()
      .filter((node) => /^\d{4}-\d\d-\d\d$/.test($(node).attr("value") ?? ""));
    if (!days.length || days.length !== options.length)
      throw new Error("ProTickets: unrecognised WordPress calendar dates");
    for (const [index, day] of days.entries()) {
      const date = $(options[index]).attr("value")!;
      const heading = text($(day).prev(".weekday-title").text());
      // The date selector supplies the year missing from headings. Validate
      // the association rather than guessing a year around New Year's Day.
      const relative =
        heading === "I dag" ? 0 : heading === "I morgen" ? 1 : null;
      if (
        relative !== null
          ? moment
              .tz(now, "Europe/Copenhagen")
              .add(relative, "days")
              .format("YYYY-MM-DD") !== date
          : danishDate(heading) !== date.slice(4)
      )
        throw new Error("ProTickets: WordPress calendar date mismatch");
      for (const card of $(day).find(".perf").toArray())
        for (const link of $(card)
          .find('.perftime a[href*="PerfID="]')
          .toArray())
          add(
            $(card).find(".showtitle").text(),
            date,
            $(link).text(),
            $(link).attr("href"),
          );
    }
  } else {
    if (!$(".ptMoviesToday").length)
      throw new Error("ProTickets: unrecognised modern calendar");
    for (const day of $(".ptMoviesToday").toArray()) {
      const match = /^(\d\d)-(\d\d)-(\d{4})$/.exec(
        text($(day).find(".ptCommonHeading h4").text()),
      );
      if (!match) throw new Error("ProTickets: invalid modern calendar date");
      const date = `${match[3]}-${match[2]}-${match[1]}`;
      for (const card of $(day).find(".ptCurrentMoviesSliderItem").toArray())
        for (const link of $(card)
          .find('.ptCurrentMoviesSliderBtn a[href*="PerfID="]')
          .toArray())
          add(
            $(card).find("h5").text(),
            date,
            $(link).text(),
            $(link).attr("href"),
          );
    }
  }
  return {
    provider: "ProTickets",
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()],
    showings,
  };
}
