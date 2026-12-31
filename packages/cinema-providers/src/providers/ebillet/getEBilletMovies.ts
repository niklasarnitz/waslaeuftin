import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  creditNames,
  movieFallback,
  plainText,
} from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const HOST = "https://buy.ebillet.dk";
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("EBillet: invalid record");
  return value as Record<string, unknown>;
};
const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new Error("EBillet: invalid array");
  return value;
};
const id = (value: unknown): string => {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    !/^[1-9]\d*$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value))
  )
    throw new Error("EBillet: invalid native ID");
  return String(value);
};
const zonedTime = (value: unknown): moment.Moment => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(
      value,
    )
  )
    throw new Error("EBillet: missing or invalid zoned time");
  const parsed = moment.parseZone(value, moment.ISO_8601, true);
  if (!parsed.isValid()) throw new Error("EBillet: invalid zoned time");
  return parsed;
};
const activeWindow = (value: unknown, now: number): boolean => {
  const window = record(value);
  if (typeof window.enabled !== "boolean")
    throw new Error("EBillet: invalid availability flag");
  if (!window.enabled) return false;
  // Year 0001 is the provider's unbounded-start sentinel, not a local wall time.
  const start = zonedTime(window.start).valueOf();
  const end = zonedTime(window.end).valueOf();
  // Some venues close reservations before they open. The interval is empty.
  return now >= start && now <= end;
};

/** Public programme API used by eBillet's own cinema embeds. Native sessions
 * are organizer-scoped; base IDs group versions and are not film identities.
 */
export const getEBilletMovies = async (
  cinemaId: number,
  organizerId: string,
): Promise<ProviderCatalog> => {
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0)
    throw new Error("EBillet: invalid cinema ID");
  const organizer = id(organizerId);
  const sourceUrl = `${HOST}/api/movies?organizerIds=${organizer}`;
  const response = await fetch(sourceUrl, {
    headers: { Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (response.status !== 200)
    throw new Error(`EBillet: schedule HTTP ${response.status}`);
  const data = record(JSON.parse(await response.text()));
  const organizers = array(data.organizers).map(record);
  if (organizers.length !== 1 || id(organizers[0]?.id) !== organizer)
    throw new Error("EBillet: schedule venue mismatch");
  const locations = new Set(
    array(organizers[0]?.locations).map((value) => {
      const location = record(value);
      if (id(location.organizerId) !== organizer)
        throw new Error("EBillet: auditorium venue mismatch");
      return id(location.id);
    }),
  );
  const now = Date.now();
  const fetchedAt = new Date(now).toISOString();
  const films = new Map<string, Record<string, unknown>>();
  for (const value of array(data.movies)) {
    const film = record(value);
    const filmId = id(film.id);
    const previous = films.get(filmId);
    if (previous && JSON.stringify(previous) !== JSON.stringify(film))
      throw new Error("EBillet: conflicting film identity");
    films.set(filmId, film);
  }
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings: ProviderCatalog["showings"] = [];
  const sessions = new Map<string, string>();
  for (const value of array(data.showtimes)) {
    const session = record(value);
    const sessionId = id(session.id);
    const filmId = id(session.movieId);
    if (id(session.organizerId) !== organizer)
      throw new Error("EBillet: session venue mismatch");
    if (!locations.has(id(session.locationId)))
      throw new Error("EBillet: unknown auditorium");
    const film = films.get(filmId);
    if (!film) throw new Error("EBillet: unknown session film");
    const start = zonedTime(session.dateTime);
    if (start.utcOffset() !== start.clone().tz("Europe/Copenhagen").utcOffset())
      throw new Error("EBillet: incorrect Copenhagen offset");
    const visible = activeWindow(session.showInfo, now);
    const canBuy = activeWindow(session.buyInfo, now);
    const canReserve = activeWindow(session.reserveInfo, now);
    const soldOut = session.freeSeats === 0;
    const previous = sessions.get(sessionId);
    const serialized = JSON.stringify(session);
    if (previous && previous !== serialized)
      throw new Error("EBillet: conflicting session identity");
    if (previous) continue;
    sessions.set(sessionId, serialized);
    if (!visible || start.valueOf() <= now) continue;
    const providerFilmId = `${organizer}:${filmId}`;
    let movie = movies.get(providerFilmId);
    if (!movie) {
      // Hidden private bookings can reference an untitled placeholder.
      const name = plainText(film.name);
      if (!name) throw new Error("EBillet: missing film title");
      const originalTitle = plainText(film.originalName);
      const directors = creditNames(film.directors);
      const cast = creditNames(film.actors);
      const duration =
        typeof film.length === "string"
          ? /^(\d{1,2}):([0-5]\d)$/.exec(film.length)
          : null;
      const runtime = duration
        ? Number(duration[1]) * 60 + Number(duration[2])
        : 0;
      const evidence = {
        ...(originalTitle ? { originalTitle } : {}),
        ...(directors?.length ? { director: directors.join(", ") } : {}),
        ...(cast ? { cast } : {}),
        ...(runtime > 0 && runtime <= 1500 ? { runtimeMinutes: runtime } : {}),
      };
      const posters = film.posters ? record(film.posters) : {};
      const descriptions = film.descriptions ? record(film.descriptions) : {};
      movie = {
        cinemaId,
        provider: "EBillet",
        providerFilmId,
        name,
        ...(Object.keys(evidence).length ? { evidence } : {}),
        sourceMetadata: {
          sourceUrl,
          fetchedAt,
          organizerId: organizer,
          filmId,
          type: film.type,
          fallback: movieFallback(
            {
              overview:
                descriptions.da ?? film.description ?? film.shortDescription,
              posterUrl: posters.hd ?? posters.large ?? posters.small,
              genres: film.genre,
              certification: film.ageCensoring,
            },
            HOST,
          ),
        },
      };
      movies.set(providerFilmId, movie);
    }
    const room = plainText(session.locationName);
    const type = session.type
      ? plainText(record(session.type).name)
      : undefined;
    showings.push({
      cinemaId,
      provider: "EBillet",
      providerFilmId,
      providerSessionId: `${organizer}:${sessionId}`,
      movieName: movie.name,
      dateTime: start.toDate(),
      ...(movie.evidence ? { evidence: movie.evidence } : {}),
      // Visible sold-out/not-yet-on-sale screenings remain in the programme.
      bookingUrl:
        (canBuy || canReserve) && !soldOut
          ? `${HOST}/billetter/${filmId}/${sessionId}?org=${organizer}`
          : null,
      showingAdditionalData: [
        ...new Set([
          ...(room ? [room] : []),
          ...(type ? [type] : []),
          ...(film.is3D === true ? ["3D"] : []),
          ...(film.isAtmos === true ? ["Dolby Atmos"] : []),
        ]),
      ],
      sourceMetadata: {
        sourceUrl,
        fetchedAt,
        organizerId: organizer,
        sessionId,
        locationId: session.locationId,
        canBuy,
        canReserve,
        soldOut,
        freeSeats: session.freeSeats,
        timezone: "Europe/Copenhagen",
      },
    });
  }
  return {
    provider: "EBillet",
    movies: [...movies.values()],
    showings,
    // The response lists every session of the cinema, including hidden ones.
    // An empty programme could still be an outage, so it withdraws nothing.
    ...(showings.length
      ? { completeCinemaPrograms: [{ cinemaId, from: new Date(now) }] }
      : {}),
  };
};
