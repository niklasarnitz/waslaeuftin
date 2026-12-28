import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { parseLondonTime } from "@waslaeuftin/cinema-providers/internal/providers/londonTime";
import {
  movieFallback,
  plainText,
  youtubeId,
} from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const SOURCE = "https://www.picturehouses.com/api/get-movies-ajax";
// Public selector slugs, not our own city/venue slugs. Until checkout is
// verified, direct people to the official programme for their actual venue.
const venueSlugs: Record<string, string> = {
  "001": "cinema-city-picturehouse",
  "002": "arts-picturehouse-cambridge",
  "003": "little-theatre-cinema",
  "004": "the-ritzy",
  "007": "exeter-picturehouse",
  "008": "duke-of-york-s-picturehouse",
  "009": "east-dulwich",
  "010": "hackney-picturehouse",
  "011": "regal-picturehouse",
  "013": "picturehouse-at-fact",
  "014": "phoenix-picturehouse",
  "016": "the-gate",
  "017": "harbour-lights",
  "018": "city-screen-picturehouse",
  "019": "duke-s-at-komedia",
  "020": "clapham-picturehouse",
  "021": "greenwich-picturehouse",
  "022": "picturehouse-central",
  "023": "west-norwood-picturehouse",
  "024": "crouch-end-picturehouse",
  "029": "finsbury-park",
  "030": "epsom-picturehouse",
  "031": "ealing-picturehouse",
  "032": "chester-picturehouse",
};
type Request = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "status" | "text">>;

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Picturehouse: invalid programme record");
  return value as Record<string, unknown>;
};
const text = (value: unknown) => {
  if (typeof value !== "string" || !value.trim())
    throw new Error("Picturehouse: missing programme field");
  return value.trim();
};
const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value))
    throw new Error("Picturehouse: invalid programme array");
  return value;
};

/** Seven ordinary guest schedule POSTs, serially. Never follow booking URLs. */
export const getPicturehouseMovies = async (
  cinemaId: number,
  venueId: string,
  request: Request = fetch,
): Promise<ProviderCatalog> => {
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    !Object.hasOwn(venueSlugs, venueId)
  )
    throw new Error("Picturehouse: invalid cinema configuration");
  const today = moment.tz("Europe/London").startOf("day");
  const fetchedAt = new Date().toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  const completeCinemaPrograms: NonNullable<
    ProviderCatalog["completeCinemaPrograms"]
  > = [];
  for (let day = 0; day < 7; day++) {
    const date = today.clone().add(day, "days").format("YYYY-MM-DD");
    const response = await request(SOURCE, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        start_date: date,
        cinema_id: venueId,
        filters: "",
      }).toString(),
      signal: AbortSignal.timeout(60_000),
      redirect: "error",
    });
    if (response.status !== 200)
      throw new Error(`Picturehouse: schedule HTTP ${response.status}`);
    const result = record(JSON.parse(await response.text()));
    if (result.response !== "success")
      throw new Error("Picturehouse: unsuccessful schedule response");
    let daySessions = 0;
    for (const value of array(result.movies)) {
      const film = record(value);
      const sessions = array(film.movie_times);
      if (!sessions.length) continue; // The catalogue includes other venues.
      const filmId = text(film.ScheduledFilmId);
      const name = plainText(text(film.Title));
      if (!/^[A-Za-z0-9-]+$/.test(filmId) || !name)
        throw new Error("Picturehouse: invalid film identity");
      const runtime = Number(film.RunTime);
      if (!Number.isSafeInteger(runtime) || runtime <= 0 || runtime > 1500)
        throw new Error("Picturehouse: invalid runtime");
      const trailer = youtubeId(film.TrailerUrl);
      const evidence = {
        runtimeMinutes: runtime,
        ...(trailer ? { youtubeTrailerIds: [trailer] } : {}),
      };
      const movie = {
        cinemaId,
        provider: "Picturehouse",
        providerFilmId: filmId,
        name,
        evidence,
        sourceMetadata: {
          sourceUrl: SOURCE,
          fetchedAt,
          venueId,
          nativeId: film.ID,
          filmHOCode: film.FilmHOCode,
          openingDate: film.OpeningDateOriginal,
          fallback: movieFallback(
            {
              posterUrl: film.image_url,
              trailerUrl: film.TrailerUrl,
              certification: film.Rating,
            },
            SOURCE,
          ),
        },
      };
      const existingMovie = movies.get(filmId);
      if (
        existingMovie &&
        JSON.stringify(existingMovie) !== JSON.stringify(movie)
      )
        throw new Error(`Picturehouse: conflicting film ${filmId}`);
      movies.set(filmId, movie);
      for (const value of sessions) {
        const session = record(value);
        const sessionId = text(session.SessionId);
        const wall = text(session.Showtime);
        if (
          session.CinemaId !== venueId ||
          session.ScheduledFilmId !== filmId ||
          !/^\d+$/.test(sessionId) ||
          session.date_f !== date ||
          wall.slice(0, 10) !== date ||
          (session.time !== undefined && session.time !== wall.slice(11, 16)) ||
          typeof session.IsAllocatedSeating !== "boolean"
        )
          throw new Error(
            "Picturehouse: invalid session identity, venue or date",
          );
        const dateTime = parseLondonTime(wall);
        const attributes = array(session.SessionAttributesNames).map(text);
        const fullAttributes = array(session.attributes).map((value) => {
          const attribute = record(value);
          return text(attribute.attribute_full);
        });
        const room = text(session.ScreenName);
        const providerSessionId = `${venueId}:${sessionId}`;
        const showing = {
          cinemaId,
          provider: "Picturehouse",
          providerFilmId: filmId,
          providerSessionId,
          movieName: name,
          dateTime,
          evidence,
          bookingUrl: `https://www.picturehouses.com/cinema/${venueSlugs[venueId]}`,
          showingAdditionalData: [
            ...new Set([room, ...attributes, ...fullAttributes]),
          ],
          sourceMetadata: {
            sourceUrl: SOURCE,
            checkoutUrl: `https://web.picturehouses.com/order/showtimes/${venueId}-${sessionId}/${session.IsAllocatedSeating ? "seats" : "tickets"}`,
            fetchedAt,
            venueId,
            date,
            timezone: "Europe/London",
            session,
          },
        };
        const existing = showings.get(providerSessionId);
        if (existing && JSON.stringify(existing) !== JSON.stringify(showing))
          throw new Error(
            `Picturehouse: conflicting session ${providerSessionId}`,
          );
        showings.set(providerSessionId, showing);
        daySessions++;
      }
    }
    // Empty dates are not evidence that an existing programme can be withdrawn.
    // Today's feed may legitimately be exhausted after its final performance.
    if (!daySessions && day === 0) continue;
    if (!daySessions)
      throw new Error(`Picturehouse: empty programme for ${date}`);
    completeCinemaPrograms.push({
      cinemaId,
      from: parseLondonTime(`${date}T00:00:00`),
      to: parseLondonTime(
        `${today
          .clone()
          .add(day + 1, "days")
          .format("YYYY-MM-DD")}T00:00:00`,
      ),
    });
  }
  return {
    provider: "Picturehouse",
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()],
    showings: [...showings.values()],
    completeCinemaPrograms,
  };
};
