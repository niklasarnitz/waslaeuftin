import { Prisma } from "@waslaeuftin/db";

// Prisma's distinct + take can deduplicate in memory after reading every
// showing. Bound the grouped rows in SQL, before fetching movie metadata.
export const confidenceSampleQuery = (cinemaId: number, limit: number) =>
  Prisma.sql`
    SELECT m.id, m.name
    FROM (
      SELECT "movieId", MIN(id) AS "firstShowingId"
      FROM "Showing"
      WHERE "cinemaId" = ${cinemaId}
      GROUP BY "movieId"
      ORDER BY MIN(id)
      LIMIT ${limit}
    ) sample
    JOIN "Movie" m ON m.id = sample."movieId"
    ORDER BY sample."firstShowingId"
  `;

export interface CinemaWithoutRecentShowings {
  id: number;
  name: string;
  slug: string;
  cityName: string;
  latestShowing: Date | null;
}

// The existing (cinemaId, dateTime) index supports one backwards lookup per
// cinema. LEFT JOIN is important: cinemas with no showings belong in the audit.
export const cinemasWithoutRecentShowingsQuery = (cutoffDate: Date) =>
  Prisma.sql`
    SELECT c.id, c.name, c.slug, city.name AS "cityName",
      latest."dateTime" AS "latestShowing"
    FROM "Cinema" c
    JOIN "City" city ON city.id = c."cityId"
    LEFT JOIN LATERAL (
      SELECT s."dateTime"
      FROM "Showing" s
      WHERE s."cinemaId" = c.id
      ORDER BY s."dateTime" DESC
      LIMIT 1
    ) latest ON true
    WHERE latest."dateTime" IS NULL OR latest."dateTime" < ${cutoffDate}
    ORDER BY city.name, c.name
  `;

// Keep this expression identical to the partial index and its statistics.
export const invalidBookingUrlsQuery = Prisma.sql`
  SELECT
    CASE
      WHEN c."italyProvider" IS NOT NULL THEN c."italyProvider"
      WHEN c."comtradaCineOrderMetadataId" IS NOT NULL THEN 'Comtrada'
      WHEN c."isKinoTicketsExpress" = true THEN 'KinoTicketsExpress'
      WHEN c."kinoHeldCinemasMetadataId" IS NOT NULL THEN 'Kinoheld'
      WHEN c."cinemaxxVueCinemasMetadataId" IS NOT NULL THEN 'Cinemaxx/Vue'
      WHEN c."premiumKinoSubdomain" IS NOT NULL THEN 'PremiumKino'
      WHEN c."cineStarCinemaId" IS NOT NULL THEN 'CineStar'
      WHEN c."cineplexCinemaId" IS NOT NULL THEN 'Cineplex'
      WHEN c."cineplexxAtCinemaId" IS NOT NULL THEN 'Cineplexx AT'
      WHEN c."myVueCinemaId" IS NOT NULL THEN 'MyVue'
      WHEN c."everymanCinemaId" IS NOT NULL THEN 'Everyman'
      WHEN c."showcaseCinemaId" IS NOT NULL THEN 'Showcase'
      WHEN c."picturehouseCinemaId" IS NOT NULL THEN 'Picturehouse'
      WHEN c."theLightSlug" IS NOT NULL THEN 'TheLight'
      WHEN c."odeonCinemaId" IS NOT NULL THEN 'OdeonUK'
      WHEN c."cineworldCinemaId" IS NOT NULL THEN 'CineworldUK'
      WHEN c."merlinSlug" IS NOT NULL THEN 'Merlin'
      WHEN c."picturedromeSlug" IS NOT NULL THEN 'Picturedrome'
      WHEN c."reelSlug" IS NOT NULL THEN 'Reel'
      WHEN c."welshIndependentSlug" IS NOT NULL THEN 'WelshIndependent'
      WHEN c."irelandProvider" IS NOT NULL THEN c."irelandProvider"
      WHEN c."denmarkProvider" IS NOT NULL THEN c."denmarkProvider"
      ELSE 'Unknown'
    END AS provider,
    SUM(invalid.count)::int AS count
  FROM (
    SELECT "cinemaId", COUNT(*) AS count
    FROM "Showing"
    WHERE coalesce(length("bookingUrl"), 0) < 15
    GROUP BY "cinemaId"
  ) invalid
  JOIN "Cinema" c ON c.id = invalid."cinemaId"
  GROUP BY provider
  ORDER BY count DESC
`;

export interface RepairTargetSlot {
  cinemaId: number;
  movieId: number;
  dateTime: Date;
}

// Use the captured source times, not a re-read of source rows that might have
// changed during TMDB evaluation. JSON keeps the parameter count bounded even
// for large review queues. Include every movie/session at these cinema/time
// pairs, including unlisted showings outside the review queue.
export const repairOccupancyQuery = (
  slots: Pick<RepairTargetSlot, "cinemaId" | "dateTime">[],
) =>
  Prisma.sql`
    SELECT DISTINCT s."cinemaId", s."movieId", s."dateTime"
    FROM jsonb_to_recordset(${JSON.stringify(slots)}::jsonb)
      AS target("cinemaId" integer, "dateTime" timestamp(3))
    JOIN "Showing" s ON s."cinemaId" = target."cinemaId"
      AND s."dateTime" = target."dateTime"
  `;
