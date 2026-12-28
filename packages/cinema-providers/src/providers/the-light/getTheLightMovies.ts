import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { parseLondonTime } from "@waslaeuftin/cinema-providers/internal/providers/londonTime";
import {
  movieFallback,
  plainText,
} from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const VENUES = new Set([
  "addlestone",
  "banbury",
  "bolton",
  "bradford",
  "cambridge",
  "huddersfield",
  "newbrighton",
  "redhill",
  "sheffield",
  "sittingbourne",
  "stockport",
  "thetford",
  "walsall",
  "wisbech",
]);
type Request = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "status" | "text">>;
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("TheLight: invalid programme record");
  return value as Record<string, unknown>;
};
const text = (value: unknown) => {
  if (typeof value !== "string" || !value.trim())
    throw new Error("TheLight: missing programme field");
  return value.trim();
};
const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value))
    throw new Error("TheLight: invalid programme array");
  return value;
};
const dateKey = (value: unknown) => {
  const key = text(value);
  if (!/^\d{8}$/.test(key)) throw new Error("TheLight: invalid date key");
  const date = `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
  parseLondonTime(`${date}T00:00:00`);
  return date;
};

/** JSON only: never evaluate the public page's JavaScript. No booking requests. */
export const getTheLightMovies = async (
  cinemaId: number,
  slug: string,
  request: Request = fetch,
): Promise<ProviderCatalog> => {
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0 || !VENUES.has(slug))
    throw new Error("TheLight: invalid cinema configuration");
  const origin = `https://${slug}.thelight.co.uk`;
  const sourceUrl = `${origin}/cinema/guide`;
  const response = await request(sourceUrl, {
    headers: { Accept: "text/html" },
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  if (response.status !== 200)
    throw new Error(`TheLight: guide HTTP ${response.status}`);
  const $ = load(await response.text());
  const scripts = $("script:not([src])")
    .toArray()
    .map((node) => $(node).text());
  const assignments = scripts.flatMap((script) => [
    ...script.matchAll(/\bvar\s+__guideData\s*=\s*([^\r\n]+);\s*(?:\r?$)/gm),
  ]);
  if (assignments.length !== 1)
    throw new Error("TheLight: missing or ambiguous guide data");
  const films = array(JSON.parse(assignments[0]![1]!));
  const tabs = new Set(
    $("[data-action='show-day'][data-arg]")
      .toArray()
      .map((node) => dateKey($(node).attr("data-arg"))),
  );
  if (!tabs.size || tabs.size > 14)
    throw new Error("TheLight: invalid guide date coverage");
  const today = moment.tz("Europe/London").startOf("day");
  const lower = today.format("YYYY-MM-DD");
  const upper = today.clone().add(14, "days").format("YYYY-MM-DD");
  if ([...tabs].some((date) => date < lower || date >= upper))
    throw new Error("TheLight: stale or unbounded guide date coverage");
  const fetchedAt = new Date().toISOString();
  const now = Date.now();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  const observedDates = new Set<string>();
  for (const value of films) {
    const film = record(value);
    const dates = array(film.Dates);
    if (!dates.length) continue;
    // MovieId is the native film identity; ID is the website programme record.
    const filmId = text(film.MovieId);
    const name = plainText(text(film.Title));
    const filmUrl = new URL(text(film.Url), origin);
    if (
      !/^[A-Za-z0-9-]+$/.test(filmId) ||
      !name ||
      filmUrl.origin !== origin ||
      filmUrl.username ||
      filmUrl.password ||
      !/^\/[a-z0-9-]+\/?$/.test(filmUrl.pathname) ||
      filmUrl.search ||
      filmUrl.hash
    )
      throw new Error("TheLight: invalid film identity or URL");
    const runtime = /^(?:(\d+)h\s*)?(\d+)m$/.exec(text(film.Runtime));
    const minutes = runtime
      ? Number(runtime[1] || 0) * 60 + Number(runtime[2])
      : 0;
    if (!minutes || minutes > 1500)
      throw new Error("TheLight: invalid runtime");
    const evidence = { runtimeMinutes: minutes };
    const movie = {
      cinemaId,
      provider: "TheLight",
      providerFilmId: filmId,
      name,
      evidence,
      sourceMetadata: {
        sourceUrl,
        fetchedAt,
        filmUrl: filmUrl.href,
        programmeId: film.ID,
        language: film.Language,
        fallback: movieFallback(
          { overview: film.Summary, certification: film.Cert },
          origin,
        ),
      },
    };
    const existingMovie = movies.get(filmId);
    if (
      existingMovie &&
      JSON.stringify(existingMovie) !== JSON.stringify(movie)
    )
      throw new Error(`TheLight: conflicting film ${filmId}`);
    movies.set(filmId, movie);
    for (const value of dates) {
      const group = record(value);
      const date = dateKey(group.Key);
      if (!tabs.has(date))
        throw new Error("TheLight: session outside observed date coverage");
      for (const value of array(group.Sessions)) {
        const session = record(value);
        const time = text(session.Sort);
        if (
          !/^\d{4}$/.test(time) ||
          session.Display !== `${time.slice(0, 2)}.${time.slice(2)}`
        )
          throw new Error("TheLight: invalid session time");
        const dateTime = parseLondonTime(
          `${date}T${time.slice(0, 2)}:${time.slice(2)}:00`,
        );
        const boid =
          session.BOID === undefined ||
          session.BOID === null ||
          session.BOID === ""
            ? undefined
            : text(session.BOID);
        // Expired, disabled controls have no persistent native session identity.
        // They cannot be inserted and do not establish replacement coverage.
        if (!boid && dateTime.valueOf() < now) continue;
        if (
          !boid ||
          !/^\d+$/.test(boid) ||
          session.Native !== true ||
          (session.Url !== undefined && session.Url !== "")
        )
          throw new Error("TheLight: invalid or missing native session ID");
        const collections = array(session.Collections).map(record);
        const tags = [
          text(session.FormatDisplay),
          ...collections
            .map((item) => plainText(text(item.Title))!)
            .filter(Boolean),
        ];
        const showing = {
          cinemaId,
          provider: "TheLight",
          providerFilmId: filmId,
          providerSessionId: `${slug}:${boid}`,
          movieName: name,
          evidence,
          dateTime,
          // Source-derived BookBuy hash router; not a claim of usable checkout.
          bookingUrl: `${origin}/#!book/cinema/${boid}`,
          showingAdditionalData: [...new Set(tags)],
          sourceMetadata: {
            sourceUrl,
            fetchedAt,
            filmUrl: filmUrl.href,
            date,
            timezone: "Europe/London",
            session,
          },
        };
        const existing = showings.get(boid);
        if (existing && JSON.stringify(existing) !== JSON.stringify(showing))
          throw new Error(`TheLight: conflicting session ${boid}`);
        showings.set(boid, showing);
        observedDates.add(date);
      }
    }
  }
  if (!showings.size) throw new Error("TheLight: empty programme");
  // Only populated, explicitly advertised dates. Never infer coverage across holes,
  // and never use the final sparse advance screening as an unbounded horizon.
  const completeCinemaPrograms = [...observedDates].sort().map((date) => ({
    cinemaId,
    from: parseLondonTime(`${date}T00:00:00`),
    to: parseLondonTime(
      `${moment.utc(date).add(1, "day").format("YYYY-MM-DD")}T00:00:00`,
    ),
  }));
  return {
    provider: "TheLight",
    fetchedCinemaIds: [cinemaId],
    movies: [...movies.values()].filter((movie) =>
      [...showings.values()].some(
        (showing) => showing.providerFilmId === movie.providerFilmId,
      ),
    ),
    showings: [...showings.values()],
    completeCinemaPrograms,
  };
};
