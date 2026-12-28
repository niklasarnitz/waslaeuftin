import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  describeFailedResponse,
  fetchTextWithBun,
} from "@waslaeuftin/cinema-providers/internal/fetchText";
import { dublinTime } from "@waslaeuftin/cinema-providers/internal/providers/ireland/dublinTime";
import { parseLondonTime } from "@waslaeuftin/cinema-providers/internal/providers/londonTime";
import { ticketLabels } from "@waslaeuftin/cinema-providers/internal/ticketLabels";

const GERMANY = {
  origin: "https://www.cinemaxx.de",
  provider: "CinemaxxVue",
  bookingPath: "/buchtickets/zusammenfassung",
  timezone: "Europe/Berlin",
  titleSuffix: /\s*\|\s*CinemaxX\s*$/i,
  brand: /^CinemaxX$/i,
} as const;
const UK = {
  origin: "https://www.myvue.com",
  provider: "MyVue",
  bookingPath: "/book-tickets/summary",
  timezone: "Europe/London",
  titleSuffix: /\s*\|\s*(?:Vue Cinema Times & Book Tickets\s*\|\s*)?Vue\s*$/i,
  brand: /^(?:MyVue|Vue(?: Cinema Times & Book Tickets)?)$/i,
} as const;
const ITALY = {
  origin: "https://www.thespacecinema.it",
  provider: "TheSpace",
  bookingPath: "/prenotare-il-biglietto/summary",
  timezone: "Europe/Rome",
  titleSuffix: /\s*\|\s*The Space Cinema\s*$/i,
  brand: /^The Space Cinema$/i,
} as const;
type Configuration = typeof GERMANY | typeof UK | typeof ITALY;

const plain = (value: unknown): string | undefined =>
  typeof value === "string"
    ? load(value).text().trim() || undefined
    : undefined;
const media = (value: unknown): string | undefined => {
  try {
    const url = new URL(typeof value === "string" ? value : "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
};

type Attribute = { name: string };
export interface CinemaxxVueFilm {
  filmId?: string;
  filmTitle: string;
  filmUrl?: string;
  originalTitle?: string;
  cast?: string | null;
  releaseDate?: string | null;
  synopsisShort?: string | null;
  posterImageSrc?: string | null;
  genres?: string[];
  certificate?: { name?: string | null };
  director?: string | null;
  runningTime?: number | null;
  isDurationUnknown?: boolean | null;
  filmAttributes: Attribute[];
  showingGroups: {
    sessions: {
      sessionId: string;
      showTimeWithTimeZone: string;
      bookingUrl: string;
      formattedPrice?: string | null;
      isPriceVisible?: boolean;
      isBookingAvailable?: boolean;
      isSoldOut?: boolean;
      screenName: string;
      endTime?: string;
      attributes: Attribute[];
    }[];
  }[];
}
export interface CinemaxxVueCinema {
  cinemaId: string;
  cinemaName: string;
  fullName: string;
}

type Request = typeof fetchTextWithBun;

const parseResult = <T>(body: string): T => {
  const data = JSON.parse(body) as { result: T | null; errorMessage?: string };
  if (data.result == null || data.errorMessage) {
    throw new Error(`CinemaxX/Vue: ${data.errorMessage || "missing result"}`);
  }
  return data.result;
};

// One guest session per client/update batch, isolated by origin and instance.
// No film-response cache survives a refresh.
const createClient = (configuration: Configuration, request: Request) => {
  const { origin, titleSuffix, brand } = configuration;
  const api = `${origin}/api/microservice`;
  let guestCookies: Promise<string> | undefined;
  const filmTitles = new Map<string, Promise<string>>();
  const recoverTitle = async (film: CinemaxxVueFilm) => {
    if (film.filmTitle.trim()) return;
    if (film.originalTitle?.trim()) {
      film.filmTitle = film.originalTitle;
      return;
    }
    const url = new URL(film.filmUrl ?? "", origin);
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith("/film/")
    )
      throw new Error("CinemaxX/Vue: missing title and film URL");
    let title = filmTitles.get(url.href);
    if (!title) {
      title = request(url.href, { Accept: "text/html" }).then((response) => {
        if (response.status !== 200)
          throw new Error(describeFailedResponse(response));
        const value = load(response.body)("title").text();
        const semanticTitle = value.replace(titleSuffix, "").trim();
        if (!semanticTitle || brand.test(semanticTitle))
          throw new Error(`CinemaxX/Vue: missing title for ${url.pathname}`);
        return configuration.provider === "CinemaxxVue" ? value : semanticTitle;
      });
      filmTitles.set(url.href, title);
    }
    film.filmTitle = await title;
  };
  const authenticate = async () => {
    const response = await request(
      `${api}/auth/token`,
      { Accept: "application/json" },
      "POST",
    );
    if (response.status !== 200)
      throw new Error(describeFailedResponse(response));
    parseResult<unknown>(response.body);
    const cookies = response.cookies
      ?.map((cookie) => cookie.split(";")[0])
      .join("; ");
    if (!cookies)
      throw new Error("CinemaxX/Vue: guest authentication returned no cookies");
    return cookies;
  };
  const get = async <T>(path: string, authenticated: boolean): Promise<T> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (authenticated) {
        guestCookies ??= authenticate().catch((error: unknown) => {
          guestCookies = undefined;
          throw error;
        });
        headers.Cookie = await guestCookies;
      }
      const response = await request(`${api}${path}`, headers);
      if (response.status === 401 && authenticated && attempt === 0) {
        guestCookies = undefined;
        continue;
      }
      if (response.status !== 200)
        throw new Error(describeFailedResponse(response));
      return parseResult<T>(response.body);
    }
    throw new Error("CinemaxX/Vue: authentication failed");
  };
  return {
    async getCinemas() {
      const groups = await get<{ cinemas: CinemaxxVueCinema[] }[]>(
        "/showings/cinemas",
        false,
      );
      return groups.flatMap((group) => group.cinemas);
    },
    async getMovies(
      cinemaId: number,
      providerCinemaId: number,
    ): Promise<ProviderCatalog> {
      const films = await get<CinemaxxVueFilm[]>(
        `/showings/cinemas/${providerCinemaId}/films`,
        true,
      );
      await Promise.all(films.map(recoverTitle));
      return parseFilms(cinemaId, providerCinemaId, films, configuration);
    },
  };
};

export const createCinemaxxVueClient = (request: Request = fetchTextWithBun) =>
  createClient(GERMANY, request);

export const createMyVueClient = (request: Request = fetchTextWithBun) =>
  createClient(UK, request);

// The same guest API serves both countries. These are Liffey Valley, Ashbourne and Limerick.
export const isIrishVueCinema = (id: number) =>
  [10011, 10094, 10095].includes(id);

export const createTheSpaceClient = (request: Request = fetchTextWithBun) =>
  createClient(ITALY, request);

const parseFilms = (
  cinemaId: number,
  providerCinemaId: number,
  films: CinemaxxVueFilm[],
  configuration: Configuration,
): ProviderCatalog => {
  const { origin, provider, bookingPath } = configuration;
  const irish = provider === "MyVue" && isIrishVueCinema(providerCinemaId);
  const timezone = irish ? "Europe/Dublin" : configuration.timezone;
  const showings: ProviderCatalog["showings"] = [];
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const sessions = new Map<string, string>();
  for (const film of films) {
    if (!film.filmTitle.trim())
      throw new Error("CinemaxX/Vue: empty film title");
    const evidence = {
      ...(typeof film.cast === "string" && film.cast.trim()
        ? {
            cast: film.cast
              .split(",")
              .map((name) => name.trim())
              .filter(Boolean),
          }
        : {}),
      ...(typeof film.releaseDate === "string" &&
      /^\d{4}-\d{2}-\d{2}(?:T00:00:00)?$/.test(film.releaseDate) &&
      moment(film.releaseDate.slice(0, 10), "YYYY-MM-DD", true).isValid()
        ? { catalogReleaseDate: film.releaseDate.slice(0, 10) }
        : {}),
      ...(typeof film.originalTitle === "string" && film.originalTitle.trim()
        ? { originalTitle: film.originalTitle }
        : {}),
      ...(typeof film.director === "string" && film.director.trim()
        ? { director: film.director.trim() }
        : {}),
      ...(film.isDurationUnknown !== true &&
      typeof film.runningTime === "number" &&
      Number.isSafeInteger(film.runningTime) &&
      film.runningTime > 0
        ? { runtimeMinutes: film.runningTime }
        : {}),
    };
    const fallback = Object.fromEntries(
      Object.entries({
        overview: plain(film.synopsisShort),
        posterUrl: media(film.posterImageSrc),
        genres: Array.isArray(film.genres)
          ? film.genres.map(plain).filter(Boolean).join(", ") || undefined
          : undefined,
        certification: plain(film.certificate?.name),
      }).filter(([, value]) => value !== undefined),
    );
    for (const group of film.showingGroups) {
      for (const session of group.sessions) {
        if (typeof session.sessionId !== "string" || !session.sessionId.trim())
          throw new Error("CinemaxX/Vue: missing session identity");
        const fingerprint = JSON.stringify([
          film.filmTitle,
          film.filmUrl,
          film.filmId,
          evidence,
          session,
        ]);
        const previous = sessions.get(session.sessionId);
        if (previous && previous !== fingerprint)
          throw new Error(
            `CinemaxX/Vue: conflicting session ${session.sessionId}`,
          );
        if (previous) continue;
        const dateTime = new Date(session.showTimeWithTimeZone);
        if (
          !/(?:Z|[+-]\d{2}:\d{2})$/.test(session.showTimeWithTimeZone) ||
          Number.isNaN(dateTime.getTime()) ||
          (provider !== "CinemaxxVue" &&
            moment(dateTime).tz(timezone).format("YYYY-MM-DDTHH:mm:ssZ") !==
              session.showTimeWithTimeZone.replace(/Z$/, "+00:00"))
        ) {
          throw new Error(
            `CinemaxX/Vue: invalid zoned time for session ${session.sessionId}`,
          );
        }
        const bookingUrl = new URL(session.bookingUrl, origin);
        if (
          provider === "TheSpace" &&
          bookingUrl.origin === "https://thespacecinema.it"
        )
          bookingUrl.hostname = "www.thespacecinema.it";
        const bookingParts = bookingUrl.pathname.split("/");
        if (
          bookingUrl.origin !== origin ||
          bookingUrl.username ||
          bookingUrl.password ||
          !bookingParts[4] ||
          bookingParts[5] !== session.sessionId ||
          !bookingUrl.pathname.startsWith(
            `${bookingPath}/${providerCinemaId}/`,
          ) ||
          (provider !== "CinemaxxVue" &&
            (bookingParts.length !== 6 ||
              (film.filmId !== undefined && film.filmId !== bookingParts[4])))
        ) {
          throw new Error(
            `CinemaxX/Vue: wrong cinema booking URL for session ${session.sessionId}`,
          );
        }
        sessions.set(session.sessionId, fingerprint);
        let end: moment.Moment | undefined;
        if (
          typeof session.endTime === "string" &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(session.endTime)
        ) {
          if (provider === "MyVue") {
            try {
              end = moment(
                irish
                  ? dublinTime(session.endTime)
                  : parseLondonTime(session.endTime),
              ).tz(timezone);
            } catch {
              // Optional booking metadata must not invalidate a valid session.
            }
          } else {
            end = moment.tz(
              session.endTime,
              "YYYY-MM-DDTHH:mm:ss",
              true,
              timezone,
            );
          }
        }
        const booking = {
          ...(session.isPriceVisible === true && plain(session.formattedPrice)
            ? { price: plain(session.formattedPrice) }
            : {}),
          ...(typeof session.isSoldOut === "boolean"
            ? { soldOut: session.isSoldOut }
            : {}),
          ...(typeof session.isBookingAvailable === "boolean"
            ? { bookable: session.isBookingAvailable }
            : {}),
          ...(end?.isValid() &&
          end.format("YYYY-MM-DDTHH:mm:ss") === session.endTime &&
          end.clone().add(1, "hour").format("YYYY-MM-DDTHH:mm:ss") !==
            session.endTime &&
          end.clone().subtract(1, "hour").format("YYYY-MM-DDTHH:mm:ss") !==
            session.endTime &&
          end.valueOf() > dateTime.getTime()
            ? { endsAt: end.format() }
            : {}),
        };
        const providerFilmId = bookingParts[4] || undefined;
        movies.set(JSON.stringify([providerFilmId, film.filmTitle]), {
          cinemaId,
          name: film.filmTitle,
          provider,
          providerFilmId,
          ...(Object.keys(evidence).length ? { evidence } : {}),
          ...(Object.keys(fallback).length
            ? { sourceMetadata: { fallback } }
            : {}),
        });
        showings.push({
          cinemaId,
          movieName: film.filmTitle,
          provider,
          providerSessionId: session.sessionId,
          providerFilmId,
          ...(Object.keys(evidence).length ? { evidence } : {}),
          ...(Object.keys(booking).length
            ? { sourceMetadata: { booking } }
            : {}),
          dateTime,
          bookingUrl: bookingUrl.href,
          showingAdditionalData: [
            ...new Set(
              [
                session.screenName,
                ...session.attributes.map((attribute) => attribute.name),
                ...film.filmAttributes.map((attribute) => attribute.name),
                ...(session.isSoldOut === true
                  ? ["Ausverkauft"]
                  : ticketLabels(session.isBookingAvailable)),
                ...(session.isPriceVisible === true &&
                typeof session.formattedPrice === "string" &&
                /^\d{1,3},\d{2}\s*€$/.test(session.formattedPrice.trim())
                  ? [`Ticketpreis: ${session.formattedPrice.trim()}`]
                  : []),
              ]
                .map((value) => value.trim())
                .filter(Boolean),
            ),
          ],
        });
      }
    }
  }
  return {
    provider,
    fetchedCinemaIds: [cinemaId],
    cinemaSourceKeys: { [cinemaId]: String(providerCinemaId) },
    // The Italian response has no verified completeness guarantee yet.
    completeCinemaPrograms:
      provider === "TheSpace" ? [] : [{ cinemaId, from: new Date() }],
    movies: [...movies.values()],
    showings,
  };
};

export const parseCinemaxxVueFilms = (
  cinemaId: number,
  providerCinemaId: number,
  films: CinemaxxVueFilm[],
): ProviderCatalog => parseFilms(cinemaId, providerCinemaId, films, GERMANY);

export const parseMyVueFilms = (
  cinemaId: number,
  providerCinemaId: number,
  films: CinemaxxVueFilm[],
): ProviderCatalog => parseFilms(cinemaId, providerCinemaId, films, UK);

export const getCinemaxxVueMovies = (
  cinemaId: number,
  providerCinemaId: number,
) => createCinemaxxVueClient().getMovies(cinemaId, providerCinemaId);
export const getCinemaxxVueCinemas = () =>
  createCinemaxxVueClient().getCinemas();
