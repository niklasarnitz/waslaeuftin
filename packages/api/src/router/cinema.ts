import type { z } from "zod";

import type { db as prismaDb } from "@waslaeuftin/db";
import { discoveryProgramme } from "@waslaeuftin/api/internal/discovery";
import {
  groupProgramme,
  publicShowingSelect,
} from "@waslaeuftin/api/internal/publicProgramme";
import { getScheduleDayShowingFilter } from "@waslaeuftin/api/internal/scheduleDay";
import {
  createTRPCRouter,
  publicProcedure,
} from "@waslaeuftin/api/internal/trpc";
import {
  getAnalyticsPlatform,
  getAnalyticsSource,
  trackCinemaView,
} from "@waslaeuftin/api/internal/umami";
import {
  compareMoviesByTitle,
  getMovieGroupingKey,
} from "@waslaeuftin/core/movieGrouping";
import { Prisma } from "@waslaeuftin/db";
import {
  CinemaBySlugInputSchema,
  FavoriteMoviesInputSchema,
  LocationInputSchema,
  NearbyCinemasForMovieInputSchema,
  NearbyCinemasInputSchema,
} from "@waslaeuftin/validators";

type NearbyCinemasInput = z.infer<typeof NearbyCinemasInputSchema>;
type DbClient = typeof prismaDb;

// Rank nearby cinemas in SQL, with a bounding-box prefilter and city fallback.
export const getNearbyCinemaDistances = async (
  input: Pick<NearbyCinemasInput, "latitude" | "longitude" | "maxDistanceKm">,
  db: DbClient,
) => {
  const latDelta = (input.maxDistanceKm / 111.0) * 1.05;
  const cosLat = Math.cos((input.latitude * Math.PI) / 180);
  const lngDelta =
    (input.maxDistanceKm / (111.0 * Math.max(0.1, Math.abs(cosLat)))) * 1.05;

  const minLat = input.latitude - latDelta;
  const maxLat = input.latitude + latDelta;
  const minLng = input.longitude - lngDelta;
  const maxLng = input.longitude + lngDelta;

  const nearbyCinemaRows = await db.$queryRaw<
    { id: number; distance_km: number }[]
  >(Prisma.sql`
    SELECT sub.id, sub.distance_km
    FROM (
      SELECT
        c.id,
        (
          6371 * acos(
            LEAST(1.0, GREATEST(-1.0,
              cos(radians(${input.latitude}))
              * cos(radians(COALESCE(c.latitude, city.latitude)))
              * cos(radians(COALESCE(c.longitude, city.longitude)) - radians(${input.longitude}))
              + sin(radians(${input.latitude}))
              * sin(radians(COALESCE(c.latitude, city.latitude)))
            ))
          )
        ) AS distance_km
      FROM "Cinema" c
      JOIN "City" city ON city.id = c."cityId"
      WHERE c."canonicalCinemaId" IS NULL AND NOT c."isHidden"
        AND COALESCE(c.latitude, city.latitude) BETWEEN ${minLat} AND ${maxLat}
        AND COALESCE(c.longitude, city.longitude) BETWEEN ${minLng} AND ${maxLng}
    ) sub
    WHERE sub.distance_km <= ${input.maxDistanceKm}
    ORDER BY sub.distance_km ASC
  `);

  return {
    cinemaIds: nearbyCinemaRows.map((row) => row.id),
    distanceById: new Map(
      nearbyCinemaRows.map((row) => [row.id, Number(row.distance_km)]),
    ),
  };
};

const programmeInclude = (where: Prisma.ShowingWhereInput) => ({
  city: { select: { name: true, slug: true } },
  showings: {
    where,
    orderBy: { dateTime: "asc" as const },
    select: publicShowingSelect,
  },
});

const getNearbyCinemasForInput = async (
  input: NearbyCinemasInput,
  db: DbClient,
) => {
  const { cinemaIds, distanceById } = await getNearbyCinemaDistances(input, db);
  if (cinemaIds.length === 0) return [];

  const cinemas = await db.cinema.findMany({
    where: { id: { in: cinemaIds } },
    include: programmeInclude(getScheduleDayShowingFilter(input.date)),
  });

  return (await groupProgramme(db, cinemas))
    .map((cinema) => ({
      ...cinema,
      distanceKm: distanceById.get(cinema.id) ?? 0,
    }))
    .sort(
      (left, right) => left.distanceKm - right.distanceKm || left.id - right.id,
    );
};

type NearbyCinema = Awaited<
  ReturnType<typeof getNearbyCinemasForInput>
>[number];

const buildNearbyMovies = <
  C extends Omit<NearbyCinema, "distanceKm"> & { distanceKm: number | null },
>(
  nearbyCinemas: C[],
  headers?: Headers,
  keepDayMetadata = false,
) => {
  type NearbyMovie = NearbyCinema["movies"][number];
  type NearbyShowing = NearbyMovie["showings"][number];
  const nowTime = Date.now();
  const grouped = new Map<
    string,
    Omit<NearbyMovie, "showings"> & {
      cinemas: {
        cinema: Omit<C, "movies">;
        showings: NearbyShowing[];
      }[];
      showingsCount: number;
      nextShowingDate?: Date;
    }
  >();

  for (const { movies, ...cinema } of nearbyCinemas) {
    for (const movie of movies) {
      const showings = movie.showings.filter(
        (showing) => showing.dateTime.getTime() > nowTime,
      );
      if (!showings.length && !keepDayMetadata) continue;
      const nextShowingDate = showings[0]?.dateTime;
      const key = getMovieGroupingKey(movie);
      const existing = grouped.get(key);
      if (!existing) {
        const { showings: _showings, ...details } = movie;
        grouped.set(key, {
          ...details,
          cinemas: [{ cinema, showings }],
          showingsCount: showings.length,
          nextShowingDate,
        });
        continue;
      }
      existing.cinemas.push({ cinema, showings });
      existing.showingsCount += showings.length;
      existing.coverUrl ??= movie.coverUrl;
      existing.tmdbMetadata ??= movie.tmdbMetadata;
      if (
        nextShowingDate &&
        (!existing.nextShowingDate ||
          nextShowingDate < existing.nextShowingDate)
      ) {
        existing.nextShowingDate = nextShowingDate;
      }
    }
  }

  for (const movie of grouped.values()) {
    movie.cinemas.sort(
      (left, right) =>
        (left.showings[0]?.dateTime.getTime() ?? Infinity) -
          (right.showings[0]?.dateTime.getTime() ?? Infinity) ||
        left.cinema.name.localeCompare(right.cinema.name) ||
        left.cinema.id - right.cinema.id,
    );
  }
  const movies = Array.from(grouped.values()).sort(compareMoviesByTitle);
  // Installed Expo versions use the display name as the React list key.
  if (
    headers?.get("x-trpc-source") === "expo-react" &&
    headers.get("x-movie-keys") !== "id"
  ) {
    const names = new Set<string>();
    for (const movie of movies) {
      while (names.has(movie.name)) movie.name += ` (#${movie.movieId})`;
      names.add(movie.name);
    }
  }
  return movies;
};

// A TMDB identity is unique in the catalogue, so this returns one movie across
// nearby cinemas. Unlike day listings, notification links cover all future days.
const getNearbyMovieByTmdbId = async (
  input: z.infer<typeof NearbyCinemasForMovieInputSchema>,
  db: DbClient,
) => {
  const { cinemaIds, distanceById } = await getNearbyCinemaDistances(input, db);
  if (!cinemaIds.length) return null;
  const catalogueMovie = await db.movie.findUnique({
    where: { tmdbMovieId: input.tmdbMovieId },
    select: { id: true },
  });
  if (!catalogueMovie) return null;
  const cinemas = await db.cinema.findMany({
    where: { id: { in: cinemaIds } },
    include: programmeInclude({
      isListed: true,
      dateTime: { gte: new Date() },
      movieId: catalogueMovie.id,
    }),
  });
  const movie = buildNearbyMovies(
    (await groupProgramme(db, cinemas)).map((cinema) => ({
      ...cinema,
      distanceKm: distanceById.get(cinema.id) ?? 0,
    })),
  )[0];
  if (!movie) return null;
  movie.cinemas.sort(
    (left, right) =>
      left.cinema.distanceKm - right.cinema.distanceKm ||
      left.cinema.id - right.cinema.id,
  );
  return movie;
};

export const cinemaRouter = createTRPCRouter({
  getDiscovery: publicProcedure
    .input(
      LocationInputSchema.extend({
        maxDistanceKm: LocationInputSchema.shape.maxDistanceKm
          .unwrap()
          .max(100),
      }),
    )
    .query(async ({ input, ctx }) => {
      const { cinemaIds } = await getNearbyCinemaDistances(input, ctx.db);
      return discoveryProgramme(ctx.db, cinemaIds);
    }),
  getCinemaBySlug: publicProcedure
    .input(CinemaBySlugInputSchema)
    .query(async ({ input, ctx }) => {
      // A stable ID deliberately wins over a stale slug, enabling canonical
      // redirects. Legacy slug-only links are resolved only when unambiguous.
      let cinemaId = input.cinemaId;
      if (cinemaId === undefined) {
        const candidates = await ctx.db.cinema.findMany({
          where: { slug: input.cinemaSlug },
          select: { id: true },
          take: 2,
        });
        const [candidate] = candidates;
        if (candidates.length !== 1 || !candidate) return null;
        cinemaId = candidate.id;
      }
      const include = programmeInclude(
        input.date
          ? getScheduleDayShowingFilter(input.date)
          : { isListed: true, dateTime: { gte: new Date() } },
      );
      let rawCinema = await ctx.db.cinema.findFirst({
        where: { id: cinemaId },
        include,
      });
      if (rawCinema?.canonicalCinemaId)
        rawCinema = await ctx.db.cinema.findFirst({
          where: { id: rawCinema.canonicalCinemaId },
          include,
        });
      if (!rawCinema) return null;
      void trackCinemaView(
        rawCinema,
        ctx.ip,
        getAnalyticsSource(ctx.headers),
        getAnalyticsPlatform(ctx.headers),
      ).catch(console.error);
      return (await groupProgramme(ctx.db, [rawCinema]))[0] ?? null;
    }),
  getNearbyCinemas: publicProcedure
    .input(NearbyCinemasInputSchema)
    .query(({ input, ctx }) => getNearbyCinemasForInput(input, ctx.db)),
  getNearbyMovies: publicProcedure
    .input(NearbyCinemasInputSchema)
    .query(async ({ input, ctx }) =>
      buildNearbyMovies(
        await getNearbyCinemasForInput(input, ctx.db),
        ctx.headers,
      ),
    ),
  getNearbyCinemasForMovie: publicProcedure
    .input(NearbyCinemasForMovieInputSchema)
    .query(({ input, ctx }) => getNearbyMovieByTmdbId(input, ctx.db)),
  getFavoriteMovies: publicProcedure
    .input(FavoriteMoviesInputSchema)
    .query(async ({ input, ctx }) => {
      if (!input.cinemaIds.length) return [];
      const movie = input.tmdbMovieId
        ? await ctx.db.movie.findUnique({
            where: { tmdbMovieId: input.tmdbMovieId },
            select: { id: true },
          })
        : null;
      if (input.tmdbMovieId && !movie) return [];
      const cinemas = await ctx.db.cinema.findMany({
        where: {
          canonicalCinemaId: null,
          isHidden: false,
          OR: [
            { id: { in: input.cinemaIds } },
            { aliases: { some: { id: { in: input.cinemaIds } } } },
          ],
        },
        include: programmeInclude({
          ...(input.tmdbMovieId && !input.date
            ? { isListed: true, dateTime: { gt: new Date() } }
            : getScheduleDayShowingFilter(input.date)),
          ...(movie ? { movieId: movie.id } : {}),
        }),
      });
      return buildNearbyMovies(
        (await groupProgramme(ctx.db, cinemas)).map((cinema) => ({
          ...cinema,
          distanceKm: null,
        })),
        ctx.headers,
        !!input.date && input.keepDayMetadata,
      );
    }),
});
