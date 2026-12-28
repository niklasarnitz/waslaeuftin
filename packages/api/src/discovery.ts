import type { Countries, db as prismaDb } from "@waslaeuftin/db";
import { programmeTitle } from "@waslaeuftin/api/internal/publicProgramme";
import { scheduleMidnight } from "@waslaeuftin/api/internal/scheduleDay";
import {
  getScheduleTimeZone,
  SCHEDULE_TIME_ZONE,
} from "@waslaeuftin/core/date";
import { Prisma } from "@waslaeuftin/db";

// The browser can apply private saves, pins and exclusions to one public area
// programme. Keep just the next start of each distinct screening variant.
export async function discoveryProgramme(
  db: typeof prismaDb,
  cinemaIds: number[],
  now = new Date(),
) {
  if (!cinemaIds.length) return [];
  const start = (
    offset: number,
  ) => Prisma.sql`CASE WHEN c.country IN ('UNITED_KINGDOM','IRELAND')
    THEN ${scheduleMidnight(now, offset, getScheduleTimeZone("UNITED_KINGDOM"))}::timestamp
    ELSE ${scheduleMidnight(now, offset, SCHEDULE_TIME_ZONE)}::timestamp END`;
  const since = start(-7);
  const until = start(7);
  const slots = await db.$queryRaw<
    {
      movieId: number;
      cinemaId: number;
      cinemaName: string;
      city: string;
      slug: string;
      country: Countries;
      region: string;
      dateTime: Date;
      rawMovieName: string;
      labels: string[] | null;
      recent: boolean;
    }[]
  >`
    WITH variants AS (
      SELECT s."movieId", s."cinemaId", s."rawMovieName", s."showingAdditionalData" AS labels,
        min(s."dateTime") AS "dateTime", min(s."createdAt") >= ${since} AS recent
      FROM "Showing" s JOIN "Cinema" c ON c.id=s."cinemaId"
      WHERE s."cinemaId" IN (${Prisma.join(cinemaIds)}) AND s."isListed"
        AND s."dateTime" > ${now}::timestamp AND s."dateTime" < ${until}
      GROUP BY s."movieId", s."cinemaId", s."rawMovieName", s."showingAdditionalData", c.country
    )
    SELECT v.*, c.name AS "cinemaName", city.name AS city, city.slug,
      c.country, CASE c.country WHEN 'GERMANY' THEN 'DE' WHEN 'AUSTRIA' THEN 'AT' WHEN 'UNITED_KINGDOM' THEN 'GB'
        WHEN 'ITALY' THEN 'IT' WHEN 'DENMARK' THEN 'DK' WHEN 'IRELAND' THEN 'IE' END AS region
    FROM variants v JOIN "Cinema" c ON c.id=v."cinemaId" JOIN "City" city ON city.id=c."cityId"
    ORDER BY v."dateTime", v."cinemaId", v."movieId"`;
  if (!slots.length) return [];
  const byFilm = new Map<number, typeof slots>();
  for (const slot of slots) {
    const group = byFilm.get(slot.movieId);
    if (group) group.push(slot);
    else byFilm.set(slot.movieId, [slot]);
  }
  const [previous, films] = await Promise.all([
    db.$queryRaw<{ movieId: number; cinemaId: number }[]>`
      SELECT DISTINCT s."movieId", s."cinemaId"
      FROM "Showing" s JOIN "Cinema" c ON c.id=s."cinemaId"
      WHERE s."cinemaId" IN (${Prisma.join(cinemaIds)}) AND s."isListed"
        AND s."dateTime" >= ${since} AND s."dateTime" <= ${now}::timestamp`,
    // Only theatrical releases in the cinema's region qualify. The generic
    // movie release date can be a festival premiere in another country.
    db.$queryRaw<
      {
        movieId: number;
        name: string;
        coverUrl: string | null;
        tmdbId: number | null;
        genres: string | null;
        runtime: number | null;
        releaseDate: string | null;
        releases: { region: string; day: string }[] | null;
      }[]
    >`
      SELECT m.id AS "movieId", m.name, m."coverUrl", m."tmdbMovieId" AS "tmdbId", t.genres, t.runtime, t."releaseDate",
        (SELECT jsonb_agg(jsonb_build_object('region', country->>'iso_3166_1', 'day', left(release->>'release_date',10)))
         FROM jsonb_path_query(t."rawDetails", '$.release_dates.results[*]') country,
              jsonb_path_query(country, '$.release_dates[*] ? (@.type == 3 || @.type == 2)') release
         WHERE country->>'iso_3166_1' IN ('DE','AT','CH','GB','IT','DK','IE') AND release->>'release_date' IS NOT NULL) AS releases
      FROM "Movie" m LEFT JOIN "TmdbMetadata" t ON t."tmdbId"=m."tmdbMovieId"
      WHERE m.id IN (${Prisma.join([...byFilm.keys()])})`,
  ]);
  const prior = new Map<number, number[]>();
  for (const { movieId, cinemaId } of previous) {
    const ids = prior.get(movieId) ?? [];
    ids.push(cinemaId);
    prior.set(movieId, ids);
  }
  return films.map((film) => ({
    ...film,
    prior: prior.get(film.movieId) ?? [],
    slots: (byFilm.get(film.movieId) ?? []).map(({ country, ...slot }) =>
      slot.region === "GB" ||
      slot.region === "IE" ||
      slot.region === "IT" ||
      slot.region === "DK"
        ? {
            ...slot,
            title: programmeTitle(country, slot.rawMovieName, film.name),
          }
        : slot,
    ),
  }));
}
