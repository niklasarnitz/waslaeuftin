import type { Countries } from "@waslaeuftin/db";
import { getScheduleDayRange } from "@waslaeuftin/api/internal/scheduleDay";
import { parseScheduleDate, SCHEDULE_TIME_ZONE } from "@waslaeuftin/core/date";
import { db } from "@waslaeuftin/db/client";

const CITIES = 6;
const SHOWINGS_PER_CITY = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_MS = 60 * 1000;
const MAX_CACHED_DAYS = 32;

export interface HomepageShowing {
  id: number;
  dateTime: Date;
  cityName: string;
  citySlug: string;
  cinemaId: number;
  cinemaName: string;
  cinemaSlug: string;
  country: Countries;
  movieId: number;
  movieName: string;
  releaseDate: string | null;
}

/**
 * The cities with the most cinemas playing in the window, each with its next
 * screenings. Both limits run inside the database: the laterals read a few rows
 * per cinema through the (cinemaId, dateTime) index, never a whole schedule.
 */
const loadCandidates = (after: Date, until: Date) =>
  db.$queryRaw<HomepageShowing[]>`
    WITH cities AS (
      SELECT city.id, city.name, city.slug, COUNT(*) AS cinemas
      FROM "City" city
      JOIN "Cinema" cinema ON cinema."cityId" = city.id
      CROSS JOIN LATERAL (
        SELECT 1
        FROM "Showing" showing
        WHERE showing."cinemaId" = cinema.id
          AND showing."isListed"
          AND showing."dateTime" > ${after}::timestamp
          AND showing."dateTime" <= ${until}::timestamp
        LIMIT 1
      ) playing
      GROUP BY city.id
      ORDER BY cinemas DESC, city.name
      LIMIT ${CITIES}
    )
    SELECT
      upcoming.*,
      cities.name AS "cityName",
      cities.slug AS "citySlug",
      movie.name AS "movieName",
      metadata."releaseDate"
    FROM cities
    CROSS JOIN LATERAL (
      SELECT
        next.*,
        cinema.id AS "cinemaId",
        cinema.name AS "cinemaName",
        cinema.slug AS "cinemaSlug",
        cinema.country
      FROM "Cinema" cinema
      CROSS JOIN LATERAL (
        SELECT showing.id, showing."dateTime", showing."movieId"
        FROM "Showing" showing
        WHERE showing."cinemaId" = cinema.id
          AND showing."isListed"
          AND showing."dateTime" > ${after}::timestamp
          AND showing."dateTime" <= ${until}::timestamp
        ORDER BY showing."dateTime"
        LIMIT 4
      ) next
      WHERE cinema."cityId" = cities.id
      ORDER BY next."dateTime", next.id
      LIMIT 40
    ) upcoming
    JOIN "Movie" movie ON movie.id = upcoming."movieId"
    LEFT JOIN "TmdbMetadata" metadata ON metadata."tmdbId" = movie."tmdbMovieId"
    ORDER BY cities.cinemas DESC, cities.name, upcoming."dateTime", upcoming.id
  `;

/** Up to three different films per city, varied across cinemas and cities. */
export function selectHomepageShowings(candidates: HomepageShowing[]) {
  const shownMovies = new Set<number>();
  return [...new Set(candidates.map(({ citySlug }) => citySlug))].map(
    (citySlug) => {
      const showings = candidates.filter((s) => s.citySlug === citySlug);
      const picked: HomepageShowing[] = [];
      const pick = (isAllowed: (showing: HomepageShowing) => boolean) => {
        for (const showing of showings) {
          if (picked.length === SHOWINGS_PER_CITY) return;
          if (picked.some(({ movieId }) => movieId === showing.movieId))
            continue;
          if (isAllowed(showing)) picked.push(showing);
        }
      };
      pick(
        ({ cinemaId, movieId }) =>
          !shownMovies.has(movieId) &&
          !picked.some((other) => other.cinemaId === cinemaId),
      );
      pick(({ movieId }) => !shownMovies.has(movieId));
      pick(() => true);
      for (const { movieId } of picked) shownMovies.add(movieId);
      return {
        name: showings[0]!.cityName,
        slug: citySlug,
        showings: picked.sort(
          (left, right) =>
            left.dateTime.getTime() - right.dateTime.getTime() ||
            left.id - right.id,
        ),
      };
    },
  );
}

export type HomepageCity = ReturnType<typeof selectHomepageShowings>[number];

const cache = new Map<
  string,
  { expires: number; cities: Promise<HomepageCity[]> }
>();

/** Screenings still to come on `date`, or within a week when none is given. */
export function homepageProgramme(date?: string): Promise<HomepageCity[]> {
  const now = Date.now();
  const day = parseScheduleDate(date);
  const key = day ? date! : "";
  const cached = cache.get(key);
  if (cached && cached.expires > now) return cached.cities;

  const range = day && getScheduleDayRange(day, SCHEDULE_TIME_ZONE);
  const after = new Date(Math.max(now, (range?.gte.getTime() ?? 0) - 1));
  const until = range?.lte ?? new Date(now + 7 * DAY_MS);
  if (until <= after) return Promise.resolve([]);

  // Concurrent requests share the pending query.
  const entry = {
    expires: Infinity,
    cities: loadCandidates(after, until).then(selectHomepageShowings),
  };
  if (cache.size >= MAX_CACHED_DAYS) cache.clear();
  cache.set(key, entry);
  entry.cities.then(
    (cities) => {
      // Reload once a selected screening has started, so none is shown late.
      entry.expires = Math.min(
        now + CACHE_MS,
        ...cities.flatMap((city) =>
          city.showings.map((showing) => showing.dateTime.getTime()),
        ),
      );
    },
    () => {
      if (cache.get(key) === entry) cache.delete(key);
    },
  );
  return entry.cities;
}
