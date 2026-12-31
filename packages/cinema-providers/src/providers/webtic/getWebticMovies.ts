import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  creditNames,
  movieFallback,
  plainText,
  youtubeId,
} from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

type Request = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "status" | "text">>;

const API = "https://secure.webtic.it/api/";
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Webtic: invalid schedule record");
  return value as Record<string, unknown>;
};
const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new Error("Webtic: invalid schedule array");
  return value;
};
const id = (value: unknown, signed = false): string => {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !(signed ? /^-?[1-9]\d*$/ : /^[1-9]\d*$/).test(String(value)) ||
    !Number.isSafeInteger(Number(value))
  )
    throw new Error("Webtic: invalid native ID");
  return String(value);
};

const startTime = (value: unknown): Date => {
  if (typeof value !== "string") throw new Error("Webtic: missing StartTime");
  const wall = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(value);
  const zoned = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/.test(
    value,
  );
  if (!wall && !zoned) throw new Error("Webtic: invalid StartTime");
  const parsed = wall
    ? moment.tz(value, "YYYY-MM-DDTHH:mm:ss", true, "Europe/Rome")
    : moment.parseZone(value, moment.ISO_8601, true);
  if (
    !parsed.isValid() ||
    (wall &&
      (parsed.format("YYYY-MM-DDTHH:mm:ss") !== value ||
        parsed.clone().add(1, "hour").format("YYYY-MM-DDTHH:mm:ss") === value))
  )
    throw new Error("Webtic: invalid StartTime");
  return parsed.toDate();
};

/** mapping is the numeric Webtic LocalId, universally (e.g. "6122", "5085", "5343").
 * The central public feed covers chains and independents without site-specific proxies.
 * IDs are venue-scoped: EventId/PerformanceId are not global Webtic identities.
 */
export const getWebticMovies = async (
  cinemaId: number,
  mapping: string,
  request: Request = fetch,
): Promise<ProviderCatalog> => {
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0)
    throw new Error("Webtic: invalid cinema ID");
  const localId = id(mapping);
  const sourceUrl = `${API}wtjsonservices.ashx?wtid=getFullScheduling&localid=${localId}`;
  const response = await request(sourceUrl, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  if (response.status !== 200)
    throw new Error(`Webtic: schedule HTTP ${response.status}`);
  const data = record(JSON.parse(await response.text()));
  if (record(data.userdata).StatusOk !== true)
    throw new Error("Webtic: unsuccessful schedule response");
  const schedule = record(record(data.DS).Scheduling);
  if (id(schedule.LocalId) !== localId)
    throw new Error("Webtic: schedule venue mismatch");
  const fetchedAt = new Date().toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  for (const value of array(schedule.Events)) {
    const event = record(value);
    // Webtic also sells theatre, concerts, and streamed events.
    if (event.Type !== "CINEMA" || event.IsStreaming === true) continue;
    const eventId = id(event.EventId);
    const name = plainText(event.Title);
    if (!name) throw new Error("Webtic: missing film title");
    const providerFilmId = `${localId}:${eventId}`;
    const duration =
      typeof event.Duration === "string"
        ? /^(\d{1,2}):([0-5]\d)$/.exec(event.Duration)
        : null;
    const runtime = duration
      ? Number(duration[1]) * 60 + Number(duration[2])
      : 0;
    const year =
      typeof event.Year === "string" && /^\d{4}$/.test(event.Year)
        ? Number(event.Year)
        : 0;
    const director = plainText(event.Director);
    const originalTitle = plainText(event.OriginalTitle);
    const cast = creditNames(event.Actors);
    // MovieId is a trailer URL, NOT a native movie or external database ID.
    const trailer = youtubeId(event.MovieId);
    const evidence = {
      ...(director ? { director } : {}),
      ...(originalTitle ? { originalTitle } : {}),
      ...(cast ? { cast } : {}),
      ...(runtime > 0 && runtime <= 1500 ? { runtimeMinutes: runtime } : {}),
      ...(year >= 1800 && year <= 2100 ? { productionYear: year } : {}),
      ...(trailer ? { youtubeTrailerIds: [trailer] } : {}),
    };
    const properties = Array.isArray(event.EventProperties)
      ? event.EventProperties.map(record)
      : [];
    const attributes = [
      ...(Array.isArray(event.Properties) ? array(event.Properties) : []),
      ...properties.map((property) => property.EventProperty),
      ...(event.Is3D === true ? ["3D"] : []),
    ]
      .map(plainText)
      .filter((text): text is string => !!text);
    const movie = {
      cinemaId,
      provider: "Webtic",
      providerFilmId,
      name,
      ...(Object.keys(evidence).length ? { evidence } : {}),
      sourceMetadata: {
        sourceUrl,
        fetchedAt,
        localId,
        eventId,
        titleId: event.TitleId,
        fallback: movieFallback(
          {
            overview: event.Description,
            posterUrl: event.Picture,
            trailerUrl: trailer
              ? `https://www.youtube.com/watch?v=${trailer}`
              : undefined,
            genres: event.Category,
            certification: properties.find(
              (p) => p.EventPropertyCategory === "RATING",
            )?.EventProperty,
          },
          API,
        ),
      },
    };
    const previousMovie = movies.get(providerFilmId);
    if (
      previousMovie &&
      JSON.stringify(previousMovie) !== JSON.stringify(movie)
    )
      throw new Error("Webtic: conflicting film identity");
    movies.set(providerFilmId, movie);
    for (const dayValue of array(event.Days)) {
      const day = record(dayValue);
      for (const performanceValue of array(day.Performances)) {
        const performance = record(performanceValue);
        // Arcadia also publishes negative IDs for scheduled but not yet
        // purchasable sessions. Preserve their sign; never turn them into a
        // different positive performance or advertise a checkout for them.
        const performanceId = id(performance.PerformanceId, true);
        const providerSessionId = `${localId}:${performanceId}`;
        const room =
          plainText(performance.ScreenName) ?? plainText(performance.Screen);
        const showing = {
          cinemaId,
          provider: "Webtic",
          providerFilmId,
          providerSessionId,
          movieName: name,
          dateTime: startTime(performance.StartTime),
          ...(Object.keys(evidence).length ? { evidence } : {}),
          bookingUrl: performanceId.startsWith("-")
            ? undefined
            : `https://secure.webtic.it/angwt/webtic.aspx?lid=${localId}&lng=it#/shoppingmode/it/0/${localId}/${eventId}/${performanceId}`,
          showingAdditionalData: [
            ...new Set([...(room ? [room] : []), ...attributes]),
          ],
          sourceMetadata: {
            sourceUrl,
            fetchedAt,
            localId,
            eventId,
            performanceId,
            timezone: "Europe/Rome",
            cinemaDay: day.Day,
            screenId: performance.ScreenId,
          },
        };
        const previous = showings.get(providerSessionId);
        if (previous && JSON.stringify(previous) !== JSON.stringify(showing))
          throw new Error("Webtic: conflicting performance identity");
        showings.set(providerSessionId, showing);
      }
    }
  }
  // No replacement window: the endpoint has no explicit coverage bounds or
  // completeness contract, and may omit exhausted/unavailable performances.
  return {
    provider: "Webtic",
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
};

/**
 * The schedule can omit performances that still sell, so look up one ticket.
 * Only an unknown performance or another start time withdraws the listing.
 */
export const isWebticTicketWithdrawn = async (
  providerFilmId: string,
  providerSessionId: string,
  dateTime: Date,
  request: Request = fetch,
): Promise<boolean> => {
  const [localId, eventId] = providerFilmId.split(":").map((part) => id(part));
  const [sessionLocalId, performanceId] = providerSessionId
    .split(":")
    .map((part) => id(part));
  if (!eventId || !performanceId || sessionLocalId !== localId)
    throw new Error("Webtic: invalid ticket identity");
  const response = await request(
    `${API}wtjsonservices.ashx?wtid=getPerformanceInfo&localid=${localId}&eventid=${eventId}&performanceid=${performanceId}`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(60_000),
      redirect: "error",
    },
  );
  if (response.status !== 200)
    throw new Error(`Webtic: ticket HTTP ${response.status}`);
  const performance = record(
    record(record(JSON.parse(await response.text())).DS).Performance,
  );
  if (performance.StatusOk === true) {
    if (id(performance.PerformanceId) !== performanceId)
      throw new Error("Webtic: ticket mismatch");
    return startTime(performance.StartTime).getTime() !== dateTime.getTime();
  }
  // Other failures, such as an unknown venue, say nothing about the ticket.
  if (
    typeof performance.Message === "string" &&
    performance.Message.startsWith("PerformanceGiorno == null")
  )
    return true;
  throw new Error("Webtic: unrecognised ticket response");
};
