import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  creditNames,
  movieFallback,
  plainText,
} from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const venues = {
  atlasbio: "5d2ab7c4-2fba-4502-8e64-b546195beab3",
  humlebio: "e5925aee-47ab-40fd-b9bd-023e2f56c3a2",
} as const;
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("AtlasDK: invalid record");
  return value as Record<string, unknown>;
};
const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new Error("AtlasDK: invalid array");
  return value;
};
const uuid = (value: unknown): string => {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  )
    throw new Error("AtlasDK: invalid native ID");
  return value.toLowerCase();
};
const time = (value: unknown): moment.Moment => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    )
  )
    throw new Error("AtlasDK: invalid zoned time");
  const parsed = moment.parseZone(value, moment.ISO_8601, true);
  if (
    !parsed.isValid() ||
    parsed.utcOffset() !== parsed.clone().tz("Europe/Copenhagen").utcOffset()
  )
    throw new Error("AtlasDK: invalid Copenhagen offset/time");
  return parsed;
};
const index = (values: unknown): Map<string, Record<string, unknown>> => {
  const result = new Map<string, Record<string, unknown>>();
  for (const value of array(values)) {
    const item = record(value);
    const id = uuid(item.id);
    const previous = result.get(id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(item))
      throw new Error("AtlasDK: conflicting native identity");
    result.set(id, item);
  }
  return result;
};

/** Direct cinema programme JSON. The sites currently request 150 calendar days.
 * This is a bounded snapshot, not a contract permitting programme withdrawal.
 * The separate CMS can hide sessions/tags; its observed lists were empty/no
 * hidden tags on both sites. This REST-only adapter does not mirror CMS rules.
 */
export async function getAtlasMovies(
  cinemaId: number,
  id: string,
): Promise<ProviderCatalog> {
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    (id !== "atlasbio" && id !== "humlebio")
  )
    throw new Error("AtlasDK: invalid cinema configuration");
  const venueId = venues[id];
  const host = `https://${id}.dk`;
  const api = `https://restapi.${id}.dk/api`;
  const now = Date.now();
  const from = moment.tz(now, "Europe/Copenhagen").startOf("day");
  const to = from.clone().add(149, "days").endOf("day");
  const query = new URLSearchParams({
    dateTimeFrom: from.format("YYYY-MM-DDTHH:mm:ss"),
    dateTimeTo: to.format("YYYY-MM-DDTHH:mm:ss"),
  }).toString();
  const sourceUrl = `${api}/cinema/${venueId}/screening?${query}`;
  const request = async (url: string): Promise<unknown> => {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status !== 200)
      throw new Error(`AtlasDK: HTTP ${response.status}`);
    return JSON.parse(await response.text()) as unknown;
  };
  const [filmData, sessionData, screenData] = await Promise.all([
    request(`${api}/movie?cinemaId=${venueId}&${query}`),
    request(sourceUrl),
    request(`${api}/cinema/${venueId}/screenhead`),
  ]);
  const films = index(filmData);
  const screens = index(screenData);
  const sessions = index(sessionData);
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings: ProviderCatalog["showings"] = [];
  for (const [sessionId, session] of sessions) {
    if (uuid(session.cinemaId) !== venueId)
      throw new Error("AtlasDK: session venue mismatch");
    const filmId = uuid(session.movieId);
    const film = films.get(filmId);
    const screenId = uuid(session.screenId);
    const screen = screens.get(screenId);
    if (!film || !screen) throw new Error("AtlasDK: unknown film or screen");
    const start = time(session.screeningTimeFrom);
    const end = time(session.screeningTimeTo);
    const saleEnd = time(session.saleTimeTo);
    if (end.valueOf() <= start.valueOf())
      throw new Error("AtlasDK: invalid screening interval");
    const restricted = array(session.restrictedToCardTypeIds);
    if (
      typeof session.availabilityStatus !== "number" ||
      !Number.isInteger(session.availabilityStatus)
    )
      throw new Error("AtlasDK: invalid availability");
    if (
      start.valueOf() <= now ||
      start.valueOf() < from.valueOf() ||
      start.valueOf() > to.valueOf() ||
      restricted.length > 0
    )
      continue;
    const providerFilmId = `${id}:${filmId}`;
    let movie = movies.get(providerFilmId);
    if (!movie) {
      const name = plainText(film.title);
      if (!name) throw new Error("AtlasDK: missing film title");
      const originalTitle = plainText(film.originalTitle);
      const director = plainText(film.director);
      const cast = creditNames(film.filmCast);
      const evidence = {
        ...(originalTitle ? { originalTitle } : {}),
        ...(director ? { director } : {}),
        ...(cast ? { cast } : {}),
        ...(typeof film.duration === "number" &&
        Number.isInteger(film.duration) &&
        film.duration > 0 &&
        film.duration <= 1500
          ? { runtimeMinutes: film.duration }
          : {}),
      };
      movie = {
        cinemaId,
        provider: "AtlasDK",
        providerFilmId,
        name,
        evidence,
        sourceMetadata: {
          sourceUrl,
          fetchedAt: new Date(now).toISOString(),
          venueId,
          filmId,
          fallback: movieFallback(
            {
              overview: film.description,
              posterUrl: Array.isArray(film.posters)
                ? film.posters[0]
                : undefined,
              trailerUrl: Array.isArray(film.trailers)
                ? film.trailers[0]
                : undefined,
              genres: Array.isArray(film.genres)
                ? film.genres.map((genre: unknown) => record(genre).name)
                : undefined,
            },
            host,
          ),
        },
      };
      movies.set(providerFilmId, movie);
    }
    const soldOut =
      typeof session.audience === "number" &&
      typeof session.maxOccupancy === "number" &&
      session.maxOccupancy > 0 &&
      session.audience >= session.maxOccupancy;
    // 3 is the observed public-sale state on both sites. Unknown states remain
    // visible but never receive a speculative purchase link. No order API calls.
    const canBook =
      session.availabilityStatus === 3 && saleEnd.valueOf() >= now && !soldOut;
    const tags = array(session.tagGroups).flatMap((group) =>
      array(record(group).tags).map((tag) => plainText(record(tag).symbol)),
    );
    showings.push({
      cinemaId,
      provider: "AtlasDK",
      providerFilmId,
      providerSessionId: `${id}:${sessionId}`,
      movieName: movie.name,
      dateTime: start.toDate(),
      evidence: movie.evidence,
      bookingUrl: canBook
        ? `${host}/site/buy/seats?screeningId=${sessionId}&cinemaId=${venueId}`
        : null,
      showingAdditionalData: [
        ...new Set(
          [
            plainText(screen.name),
            plainText(session.printType),
            plainText(session.language),
            ...[session.subtitles, session.subtitles2].map((value) => {
              const subtitle = plainText(value);
              return subtitle ? `sub: ${subtitle}` : undefined;
            }),
            ...tags,
          ].filter((value): value is string => !!value),
        ),
      ],
      sourceMetadata: {
        sourceUrl,
        fetchedAt: new Date(now).toISOString(),
        venueId,
        filmId,
        sessionId,
        screenId,
        screeningTimeTo: session.screeningTimeTo,
        availabilityStatus: session.availabilityStatus,
        saleTimeTo: session.saleTimeTo,
        canBook,
        soldOut,
        timezone: "Europe/Copenhagen",
      },
    });
  }
  return {
    provider: "AtlasDK",
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()],
    showings,
  };
}
