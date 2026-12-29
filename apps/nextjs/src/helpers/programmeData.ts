import { cache } from "react";
import moment from "moment-timezone";

import { getNearbyCinemaDistances } from "@waslaeuftin/api/internal/router/cinema";
import {
  getScheduleDayShowingFilter,
  withScheduleTimeZone,
} from "@waslaeuftin/api/internal/scheduleDay";
import { normalizeMovieTitle } from "@waslaeuftin/core";
import {
  createScheduleDate,
  getScheduleTimeZone,
} from "@waslaeuftin/core/date";
import { db } from "@waslaeuftin/db/client";
import {
  buildHighlights,
  parseProgrammeDate,
} from "@waslaeuftin/helpers/programme";
import { api } from "@waslaeuftin/trpc/server";

// Primitive keys share one request's data across metadata and page.
export const cityProgramme = cache(
  async (slug: string, date?: string, movieId?: number) => {
    const city = await db.city.findUnique({
      where: { slug },
      select: { country: true },
    });
    return api.cities.getCityMoviesAndShowingsBySlug({
      slug,
      movieId,
      date:
        parseProgrammeDate(date) ??
        createScheduleDate(
          0,
          new Date(),
          getScheduleTimeZone(city?.country ?? "GERMANY"),
        ),
    });
  },
);
export const cinemaProgramme = cache(
  async (cinemaId: number, slug: string, date?: string) => {
    const cinema = await db.cinema.findUnique({
      where: { id: cinemaId },
      select: { country: true },
    });
    return api.cinemas.getCinemaBySlug({
      cinemaId,
      cinemaSlug: slug,
      date:
        parseProgrammeDate(date) ??
        createScheduleDate(
          0,
          new Date(),
          getScheduleTimeZone(cinema?.country ?? "GERMANY"),
        ),
    });
  },
);
// Cache only the twelve displayed slots, never the full eight-day schedule.
const highlightsByCity = new Map<
  string,
  { version: number; expires: number; data: ReturnType<typeof buildHighlights> }
>();
export async function cityHighlights(
  cityId: number,
  cinemas: { lastFetchedAt: Date | null }[],
  country = "GERMANY",
) {
  const now = new Date();
  const timeZone = getScheduleTimeZone(country);
  const key = `${cityId}:${timeZone}`;
  const version = Math.max(
    0,
    ...cinemas.map((cinema) => cinema.lastFetchedAt?.getTime() ?? 0),
  );
  const cached = highlightsByCity.get(key);
  if (cached && cached.version === version && cached.expires > now.getTime())
    return cached.data;
  const tomorrow = moment(now).tz(timeZone).add(1, "day").startOf("day");
  const showings = await db.showing.findMany({
    where: {
      isListed: true,
      cinema: { cityId },
      dateTime: {
        gte: now,
        lt: tomorrow.clone().add(7, "days").toDate(),
      },
    },
    orderBy: { dateTime: "asc" },
    select: {
      dateTime: true,
      rawMovieName: true,
      showingAdditionalData: true,
      movie: { select: { id: true, name: true } },
      cinema: { select: { id: true, name: true, slug: true, country: true } },
    },
  });
  const data = buildHighlights(
    showings.map((showing) => ({
      ...showing,
      movie:
        country === "DENMARK" ||
        country === "ITALY" ||
        country === "UNITED_KINGDOM" ||
        country === "IRELAND"
          ? {
              ...showing.movie,
              name:
                normalizeMovieTitle(showing.rawMovieName).normalizedTitle ||
                showing.movie.name,
            }
          : showing.movie,
    })),
    now,
  );
  // Never carry a count past the first showtime or a local day boundary.
  const expires = Math.min(
    now.getTime() + 60000,
    tomorrow.valueOf(),
    showings[0]?.dateTime.getTime() ?? Infinity,
  );
  highlightsByCity.set(key, { version, expires, data });
  return data;
}

export async function cinemaAlternatives(
  cinema: NonNullable<Awaited<ReturnType<typeof cinemaProgramme>>>,
  date?: string,
) {
  const { id, cityId, latitude, longitude } = cinema;
  const directory = await db.cinema.findMany({
    where: {
      cityId,
      id: { not: id },
      canonicalCinemaId: null,
      isHidden: false,
    },
    orderBy: { name: "asc" },
    take: 6,
    select: { id: true, name: true, slug: true },
  });
  if (!cinema.movies.length) return { directory, nearby: [] };
  const distances =
    latitude != null && longitude != null
      ? await getNearbyCinemaDistances(
          { latitude, longitude, maxDistanceKm: 20 },
          db,
        )
      : null;
  const where = {
    ...getScheduleDayShowingFilter(parseProgrammeDate(date)),
    dateTime: { gt: new Date() },
    movieId: { in: cinema.movies.map((movie) => movie.movieId) },
  };
  const venues = await db.cinema.findMany({
    where: {
      ...(distances
        ? { id: { in: distances.cinemaIds, not: id } }
        : { cityId, id: { not: id } }),
      showings: { some: where },
    },
    select: {
      id: true,
      slug: true,
      name: true,
      country: true,
      latitude: true,
      longitude: true,
      city: { select: { name: true, slug: true } },
      showings: {
        where,
        select: {
          id: true,
          movieId: true,
          dateTime: true,
          bookingUrl: true,
          rawMovieName: true,
          showingAdditionalData: true,
        },
      },
    },
  });
  const nearby = venues
    .map(({ showings, country, latitude, longitude, ...venue }) => ({
      ...venue,
      // City-centre matches are useful, but not a measured venue distance.
      distanceKm:
        latitude == null || longitude == null
          ? null
          : (distances?.distanceById.get(venue.id) ?? null),
      showings: withScheduleTimeZone(showings, country),
    }))
    .sort(
      (a, b) =>
        (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
        a.name.localeCompare(b.name, "de"),
    );
  return { directory, nearby };
}
