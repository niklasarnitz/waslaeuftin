import {
  groupProgramme,
  localTitleCountries,
  programmeTitle,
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
  trackCityView,
} from "@waslaeuftin/api/internal/umami";
import {
  CityIdSchema,
  CityMoviesAndShowingsInputSchema,
  CityQuerySchema,
  CitySearchSchema,
  CitySlugSchema,
} from "@waslaeuftin/validators";

export const citiesRouter = createTRPCRouter({
  getCityBySlug: publicProcedure
    .input(CitySlugSchema)
    .query(async ({ input, ctx }) => {
      const city = await ctx.db.city.findUnique({
        where: {
          slug: input,
        },
      });

      return city;
    }),
  getCities: publicProcedure
    .input(CityQuerySchema)
    .query(async ({ ctx, input }) => {
      const normalizedQuery = input?.trim();

      const cities = await ctx.db.city.findMany({
        where: normalizedQuery
          ? {
              OR: [
                { name: { contains: normalizedQuery, mode: "insensitive" } },
                {
                  cinemas: {
                    some: {
                      canonicalCinemaId: null,
                      isHidden: false,
                      name: { contains: normalizedQuery, mode: "insensitive" },
                    },
                  },
                },
              ],
            }
          : undefined,
        include: {
          cinemas: {
            where: normalizedQuery
              ? {
                  canonicalCinemaId: null,
                  isHidden: false,
                  OR: [
                    {
                      name: { contains: normalizedQuery, mode: "insensitive" },
                    },
                    {
                      city: {
                        name: {
                          contains: normalizedQuery,
                          mode: "insensitive",
                        },
                      },
                    },
                  ],
                }
              : { canonicalCinemaId: null, isHidden: false },
            select: {
              name: true,
              slug: true,
              id: true,
            },
            orderBy: { name: "asc" },
          },
          _count: {
            select: {
              cinemas: { where: { canonicalCinemaId: null, isHidden: false } },
            },
          },
        },
        orderBy: { name: "asc" },
      });

      return cities;
    }),
  getCityMoviesAndShowingsBySlug: publicProcedure
    .input(CityMoviesAndShowingsInputSchema)
    .query(async ({ input, ctx }) => {
      // Without a date, today in each cinema's time zone.
      const showingsFilter = getScheduleDayShowingFilter(input.date);

      const city = await ctx.db.city.findUnique({
        where: {
          slug: input.slug,
        },
        include: {
          cinemas: {
            where: { canonicalCinemaId: null, isHidden: false },
            orderBy: {
              name: "asc",
            },
            include: {
              showings: {
                // Filter only slots, not cinemas: empty cinemas still supply
                // navigation, freshness, structured data and the city count.
                where: { ...showingsFilter, movieId: input.movieId },
                orderBy: {
                  dateTime: "asc",
                },
                select: publicShowingSelect,
              },
            },
          },
        },
      });

      if (!city) {
        return null;
      }

      // Fire-and-forget analytics tracking to prevent blocking the API response.
      void trackCityView(
        city,
        ctx.ip,
        getAnalyticsSource(ctx.headers),
        getAnalyticsPlatform(ctx.headers),
      ).catch(console.error);

      // Transform to preserve the movies[] shape per cinema for the frontend
      return {
        ...city,
        cinemas: await groupProgramme(ctx.db, city.cinemas),
      };
    }),

  search: publicProcedure
    .input(CitySearchSchema)
    .query(async ({ ctx, input }) => {
      const query = (typeof input === "string" ? input : input.query).trim();
      const location = typeof input === "string" ? undefined : input.location;
      const includeMovies =
        typeof input === "string" || input.includeMovies !== false;
      const sortByDistance = !query && location;

      // Rank all candidates before limiting; limiting alphabetically first
      // would exclude nearby places. Unknown positions are not nearby results.
      const nearest = <
        T extends { latitude: number | null; longitude: number | null },
      >(
        rows: T[],
      ) => {
        if (!sortByDistance) return rows;
        const radians = (degrees: number) => (degrees * Math.PI) / 180;
        const distance = (row: T) => {
          if (row.latitude === null || row.longitude === null) return Infinity;
          const lat = radians(row.latitude);
          const userLat = radians(location.latitude);
          return (
            1 -
            (Math.sin(userLat) * Math.sin(lat) +
              Math.cos(userLat) *
                Math.cos(lat) *
                Math.cos(radians(row.longitude - location.longitude)))
          );
        };
        return rows
          .filter((row) => row.latitude !== null && row.longitude !== null)
          .map((row) => ({ row, distance: distance(row) }))
          .sort((a, b) => a.distance - b.distance)
          .slice(0, 5)
          .map(({ row }) => row);
      };

      // Rank before limiting, or a short name such as "Hof" could be cut off by
      // alphabetically earlier cities that merely contain it.
      const needle = query.toLowerCase();
      const byNameMatch = <T extends { name: string }>(rows: T[]) => {
        const rank = (row: T) => {
          const name = row.name.toLowerCase();
          return name === needle ? 0 : name.startsWith(needle) ? 1 : 2;
        };
        return [...rows].sort((a, b) => rank(a) - rank(b)).slice(0, 5);
      };

      const cityWhere = query
        ? { name: { contains: query, mode: "insensitive" as const } }
        : undefined;

      const cinemaWhere = query
        ? { name: { contains: query, mode: "insensitive" as const } }
        : undefined;

      const upcoming = { isListed: true, dateTime: { gte: new Date() } };
      const matchingListing = {
        ...upcoming,
        cinema: { country: { in: localTitleCountries } },
        rawMovieName: { contains: query, mode: "insensitive" as const },
      };

      const [cities, cinemas, movies] = await Promise.all([
        ctx.db.city.findMany({
          where: cityWhere,
          select: {
            id: true,
            name: true,
            slug: true,
            latitude: true,
            longitude: true,
          },
          orderBy: { name: "asc" },
          take: query || sortByDistance ? undefined : 5,
        }),
        ctx.db.cinema.findMany({
          where: { ...cinemaWhere, canonicalCinemaId: null, isHidden: false },
          select: {
            id: true,
            name: true,
            slug: true,
            latitude: true,
            longitude: true,
            city: { select: { name: true, latitude: true, longitude: true } },
          },
          orderBy: { name: "asc" },
          take: sortByDistance ? undefined : 5,
        }),
        query && includeMovies
          ? ctx.db.movie.findMany({
              where: {
                OR: [
                  {
                    name: { contains: query, mode: "insensitive" },
                    showings: { some: upcoming },
                  },
                  { showings: { some: matchingListing } },
                ],
              },
              select: {
                id: true,
                name: true,
                coverUrl: true,
                tmdbMovieId: true,
                tmdbMetadata: { select: { releaseDate: true } },
                showings: {
                  where: matchingListing,
                  orderBy: { dateTime: "asc" },
                  take: 1,
                  select: {
                    rawMovieName: true,
                    cinema: { select: { country: true } },
                  },
                },
              },
              orderBy: { name: "asc" },
              take: 5,
            })
          : Promise.resolve([]),
      ]);

      return {
        cities: query ? byNameMatch(cities) : nearest(cities),
        cinemas: nearest(
          cinemas.map((cinema) => ({
            ...cinema,
            latitude: cinema.latitude ?? cinema.city.latitude,
            longitude: cinema.longitude ?? cinema.city.longitude,
          })),
        ),
        movies: movies.map(({ showings, ...movie }) => {
          const listing = showings[0];
          return listing && !movie.name.toLowerCase().includes(needle)
            ? {
                ...movie,
                name: programmeTitle(
                  listing.cinema.country,
                  listing.rawMovieName,
                  movie.name,
                ),
              }
            : movie;
        }),
      };
    }),
  getCityById: publicProcedure
    .input(CityIdSchema)
    .query(async ({ input, ctx }) => {
      const city = await ctx.db.city.findFirst({
        where: {
          id: input,
        },
      });

      return city;
    }),
});
