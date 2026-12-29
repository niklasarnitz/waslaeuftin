import { isDeepStrictEqual } from "node:util";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  describeFailedResponse,
  fetchTextWithBun,
} from "@waslaeuftin/cinema-providers/internal/fetchText";
import { parseCopenhagenTime } from "@waslaeuftin/cinema-providers/internal/providers/copenhagenTime";
import { parseLondonTime } from "@waslaeuftin/cinema-providers/internal/providers/londonTime";
import {
  creditNames,
  movieFallback,
  plainText,
} from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

type Provider = "Everyman" | "Showcase" | "VueDK";
const soldOutQuery = "?x-wwm-soldout=1";
const sites = {
  Everyman: ["www.everymancinema.com", "purchase.everymancinema.com"],
  Showcase: ["www.showcasecinemas.co.uk", "tickets.showcasecinemas.co.uk"],
  VueDK: ["www.biografenvue.dk", "bestilling.biografenvue.dk"],
} as const;

const fail = (message: string): never => {
  throw new Error(`Webedia: ${message}`);
};
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail("invalid object");
  return value as Record<string, unknown>;
};
const string = (value: unknown): string => {
  if (typeof value !== "string" || !value.trim()) return fail("missing string");
  return value;
};
const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) return fail("invalid array");
  return value;
};
const strings = (value: unknown): string[] => array(value).map(string);
const sessionLabels: Record<string, string> = {
  "Auditorium.Comfort.ElectricReclinerSeats": "Electric recliner",
  "Auditorium.Comfort.Recliners": "Recliner",
  "Auditorium.Comfort.ReservedSeating": "Reserved seating",
  "Auditorium.Experience.Luxury": "Luxury",
  "Showtime.Accessibility.ClosedCaption": "Closed captions",
  "Showtime.Accessibility.SensoryFriendly": "Sensory friendly",
  "Showtime.Accessibility.Subtitled": "Subtitles",
  "Showtime.Accessibility.AudioDescription": "Audio description",
  "Showtime.Event.SpecialEvent": "Special event",
  "Showtime.Restriction.BabyClub": "Baby Club",
  "Showtime.Restriction.KidsFriendly": "Family friendly",
  "Showtime.Restriction.SilverScreen": "Silver Screen",
  "Showtime.Service.SpecialPrice": "Special price",
};
const day = (value: unknown): string => {
  const text = string(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return fail("invalid day");
  parseLondonTime(`${text}T12:00:00`);
  return text;
};

const filmDetails = (film: Record<string, unknown>, base: string) => {
  const runtime = film.runtime;
  const direction = creditNames(film.direction);
  const cast = creditNames(film.casting);
  const release =
    typeof film.release === "string" &&
    /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(film.release) &&
    moment(film.release.slice(0, 10), "YYYY-MM-DD", true).isValid()
      ? film.release.slice(0, 10)
      : undefined;
  const evidence = {
    ...(typeof film.originalTitle === "string" && film.originalTitle.trim()
      ? { originalTitle: film.originalTitle }
      : {}),
    ...(direction?.length ? { director: direction.join(", ") } : {}),
    ...(cast?.length ? { cast } : {}),
    ...(typeof runtime === "number" &&
    Number.isSafeInteger(runtime) &&
    runtime > 0 &&
    runtime % 60 === 0
      ? { runtimeMinutes: runtime / 60 }
      : {}),
    ...(release ? { catalogReleaseDate: release } : {}),
  };
  const trailer =
    film.trailer && typeof film.trailer === "object"
      ? object(film.trailer)
      : {};
  const fallback = movieFallback(
    {
      overview: film.synopsis,
      posterUrl: film.poster,
      genres: film.genres,
      certification: film.certificate,
      trailerUrl: trailer.HD ?? trailer.SD,
    },
    base,
  );
  return {
    ...(Object.keys(evidence).length ? { evidence } : {}),
    ...(Object.keys(fallback).length ? { sourceMetadata: { fallback } } : {}),
  };
};

/** Injectable transport and clock keep fixtures on the same validation path as live data. */
export const createWebediaClient = (
  request: typeof fetchTextWithBun = fetchTextWithBun,
  now: () => Date = () => new Date(),
) => ({
  async getMovies(
    cinemaId: number,
    provider: Provider,
    venueId: string,
  ): Promise<ProviderCatalog> {
    if (
      !Number.isSafeInteger(cinemaId) ||
      cinemaId <= 0 ||
      !Object.hasOwn(sites, provider) ||
      !/^[A-Z0-9]+$/.test(venueId)
    )
      return fail("invalid cinema configuration");
    const [host, ticketHost] = sites[provider];
    const base = `https://${host}`;
    const timeZone =
      provider === "VueDK" ? "Europe/Copenhagen" : "Europe/London";
    const parseTime =
      provider === "VueDK" ? parseCopenhagenTime : parseLondonTime;
    const get = async (url: URL): Promise<unknown> => {
      const response = await request(url.href, { Accept: "application/json" });
      if (response.status !== 200)
        throw new Error(describeFailedResponse(response));
      return JSON.parse(response.body) as unknown;
    };
    const today = moment.tz(now(), timeZone).startOf("day");
    if (!today.isValid()) return fail("invalid clock");
    // Include the business interval before today's midnight. Never turn a
    // business-day API boundary (03:00) into a hole in calendar-day coverage.
    const start = today.clone().subtract(1, "day").hour(3);
    const finish = today.clone().add(8, "days").hour(3);
    const from = parseTime(today.format("YYYY-MM-DDTHH:mm:ss"));
    const to = parseTime(
      today.clone().add(8, "days").format("YYYY-MM-DDTHH:mm:ss"),
    );
    const sessions: {
      filmId: string;
      session: Record<string, unknown>;
      dateTime: Date;
    }[] = [];
    // The public endpoint is requested in intervals of at most seven local
    // days. A rejected interval rejects the entire refresh, not just that day.
    for (let cursor = start; cursor.isBefore(finish);) {
      const end = moment.min(cursor.clone().add(7, "days"), finish);
      const url = new URL("/api/gatsby-source-boxofficeapi/schedule", base);
      url.searchParams.set("from", cursor.format("YYYY-MM-DDTHH:mm:ss"));
      url.searchParams.set(
        "theaters",
        JSON.stringify({ id: venueId, timeZone }),
      );
      url.searchParams.set("to", end.format("YYYY-MM-DDTHH:mm:ss"));
      if (provider === "VueDK")
        url.searchParams.set("nin", "Showtime.Service.VIP");
      const response = object(await get(url));
      if (
        Object.keys(response).length !== 1 ||
        !Object.hasOwn(response, venueId)
      )
        return fail("wrong venue");
      const venue = object(response[venueId]);
      if (
        Object.keys(venue).some(
          (key) => !["schedule", "moviesTags", "showtimesDates"].includes(key),
        )
      )
        return fail("unrecognised schedule envelope");
      const schedule = object(venue.schedule);
      const movieTags = object(venue.moviesTags);
      for (const tags of Object.values(movieTags)) strings(tags);
      const declaredDays = new Set(array(venue.showtimesDates).map(day));
      const observedDays = new Set<string>();
      const intervalStart = sessions.length;
      for (const [filmId, rawDays] of Object.entries(schedule)) {
        if (!/^\d+$/.test(filmId)) return fail("invalid film identity");
        if (!Object.hasOwn(movieTags, filmId)) return fail("missing film tags");
        for (const [date, rawSessions] of Object.entries(object(rawDays))) {
          day(date);
          const entries = array(rawSessions);
          if (entries.length) observedDays.add(date);
          for (const rawSession of entries) {
            const session = object(rawSession);
            string(session.id);
            const local = string(session.startsAt);
            const dateTime = parseTime(local);
            const businessDay = moment
              .utc(local.slice(0, 10))
              .subtract(local.slice(11, 19) < "03:00:00" ? 1 : 0, "day")
              .format("YYYY-MM-DD");
            if (
              (businessDay !== date && local.slice(0, 10) !== date) ||
              local < cursor.format("YYYY-MM-DDTHH:mm:ss") ||
              // Vue DK includes showtimes exactly at the upper boundary;
              // adjacent responses are validated and deduplicated below.
              local > end.format("YYYY-MM-DDTHH:mm:ss") ||
              (provider !== "VueDK" &&
                local === end.format("YYYY-MM-DDTHH:mm:ss"))
            )
              return fail("session outside requested business interval");
            strings(session.tags);
            if (typeof session.isExpired !== "boolean")
              return fail("invalid expiration flag");
            // Nested schedules have not been observed in the public response;
            // do not silently discard one if the API starts returning it.
            if (array(session.nextShowtimes).length)
              return fail("unsupported nested showtimes");
            sessions.push({ filmId, session, dateTime });
          }
        }
      }
      if (!isDeepStrictEqual(declaredDays, observedDays))
        return fail("incomplete schedule dates");
      if (sessions.length === intervalStart)
        return fail("empty schedule interval");
      cursor = end;
    }
    const filmIds = [...new Set(sessions.map(({ filmId }) => filmId))];
    if (!filmIds.length) return fail("empty programme");
    const films = new Map<string, Record<string, unknown>>();
    // Repeated ids, not a comma-separated list, match the guest site's API.
    for (let offset = 0; offset < filmIds.length; offset += 40) {
      const ids = filmIds.slice(offset, offset + 40);
      const url = new URL("/api/gatsby-source-boxofficeapi/movies", base);
      url.searchParams.set("basic", "false");
      url.searchParams.set("castingLimit", "3");
      for (const id of ids) url.searchParams.append("ids", id);
      for (const rawFilm of array(await get(url))) {
        const film = object(rawFilm);
        const id = string(film.id);
        string(film.title);
        if (!ids.includes(id)) return fail("unexpected film");
        if (films.has(id) && !isDeepStrictEqual(films.get(id), film))
          return fail("conflicting film");
        films.set(id, film);
      }
      if (ids.some((id) => !films.has(id))) return fail("missing film join");
    }
    const movies = new Map<string, ProviderCatalog["movies"][number]>();
    const seen = new Map<string, unknown>();
    const rawIds = new Map<string, unknown>();
    const showings: ProviderCatalog["showings"] = [];
    for (const { filmId, session, dateTime } of sessions) {
      const ticketing = array(object(session.data).ticketing);
      const urls = ticketing.flatMap((entry) => strings(object(entry).urls));
      if (!urls.length) return fail("missing ticket URL");
      const approved = urls.map((value) => {
        const url = new URL(value);
        if (
          url.protocol !== "https:" ||
          url.host !== ticketHost ||
          url.username ||
          url.password ||
          (url.search &&
            (provider === "VueDK" || url.search !== soldOutQuery)) ||
          url.hash ||
          !/^\/launch\/ticketing\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(
            url.pathname,
          )
        )
          return fail("unapproved ticket URL");
        return url;
      });
      const booking = approved[0]!;
      if (approved.some((url) => url.href !== booking.href))
        return fail("conflicting ticket URLs");
      // The schedule id contains mutable tags and can collide across screens.
      // The actual ticket UUID is the stable public session identity.
      const providerSessionId = `${venueId}:${booking.pathname.split("/").at(-1)!.toLowerCase()}`;
      const identity = [filmId, session];
      const screenData =
        session.screen === undefined && provider !== "Showcase"
          ? {}
          : object(session.screen);
      const rawKey = JSON.stringify([session.id, screenData.name]);
      if (
        rawIds.has(rawKey) &&
        !isDeepStrictEqual(rawIds.get(rawKey), identity)
      )
        return fail("conflicting schedule session");
      rawIds.set(rawKey, identity);
      if (seen.has(providerSessionId)) {
        if (!isDeepStrictEqual(seen.get(providerSessionId), identity))
          return fail("conflicting ticket session");
        continue;
      }
      seen.set(providerSessionId, identity);
      if (dateTime < from || dateTime >= to) continue;
      const film = films.get(filmId)!;
      const name = string(film.title);
      const details = filmDetails(film, base);
      movies.set(filmId, {
        cinemaId,
        provider,
        providerFilmId: filmId,
        name,
        ...details,
      });
      const screen = plainText(screenData.name);
      const tags = strings(session.tags);
      const labels = new Set<string>();
      if (screen)
        labels.add(/^\d+$/.test(screen) ? `Screen ${screen}` : screen);
      for (const tag of tags) {
        const label =
          sessionLabels[tag] ??
          /^(?:Localization\.Language|Format\.Projection)\.([\w -]+)$/.exec(
            tag,
          )?.[1];
        if (typeof label === "string") labels.add(label);
      }
      showings.push({
        cinemaId,
        provider,
        providerFilmId: filmId,
        providerSessionId,
        movieName: name,
        dateTime,
        bookingUrl: booking.href,
        ...(details.evidence ? { evidence: details.evidence } : {}),
        showingAdditionalData: [...labels],
        sourceMetadata: {
          webedia: {
            scheduleId: session.id,
            tags,
            ...(screen ? { screen } : {}),
          },
          ...(booking.search === soldOutQuery
            ? { booking: { soldOut: true, bookable: false } }
            : session.isExpired === true
              ? { booking: { bookable: false } }
              : {}),
        },
      });
    }
    if (!showings.length) return fail("empty programme in requested window");
    return {
      provider,
      fetchedCinemaIds: [cinemaId],
      cinemaSourceKeys: { [cinemaId]: venueId },
      completeCinemaPrograms: [{ cinemaId, from, to }],
      movies: [...movies.values()],
      showings,
    };
  },
});

export const getWebediaMovies = (
  cinemaId: number,
  provider: Provider,
  venueId: string,
): Promise<ProviderCatalog> =>
  createWebediaClient().getMovies(cinemaId, provider, venueId);
