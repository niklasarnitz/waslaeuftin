import { cache } from "react";
import moment from "moment-timezone";

import { getNearbyCinemaDistances } from "@waslaeuftin/api/internal/router/cinema";
import {
  getScheduleDayShowingFilter,
  withScheduleTimeZone,
} from "@waslaeuftin/api/internal/scheduleDay";
import { createScheduleDate, parseScheduleDate } from "@waslaeuftin/core/date";
import { db } from "@waslaeuftin/db/client";
import { buildHighlights } from "@waslaeuftin/helpers/programme";
import { api } from "@waslaeuftin/trpc/server";

// Primitive keys share one request's data across metadata and page.
export const cityProgramme = cache(
  (slug: string, date?: string, movieId?: number) =>
    api.cities.getCityMoviesAndShowingsBySlug({
      slug,
      movieId,
      date: parseScheduleDate(date) ?? createScheduleDate(),
    }),
);
export const cinemaProgramme = cache(
  (cinemaId: number, slug: string, date?: string) =>
    api.cinemas.getCinemaBySlug({
      cinemaId,
      cinemaSlug: slug,
      date: parseScheduleDate(date) ?? createScheduleDate(),
    }),
);
// Cache only the twelve displayed slots, never the full eight-day schedule.
const highlightsByCity = new Map<
  number,
  { version: number; expires: number; data: ReturnType<typeof buildHighlights> }
>();
export async function cityHighlights(
  cityId: number,
  cinemas: { lastFetchedAt: Date | null }[],
) {
  const now = new Date();
  const version = Math.max(
    0,
    ...cinemas.map((cinema) => cinema.lastFetchedAt?.getTime() ?? 0),
  );
  const cached = highlightsByCity.get(cityId);
  if (cached && cached.version === version && cached.expires > now.getTime())
    return cached.data;
  const tomorrow = moment(now).tz("Europe/Berlin").add(1, "day").startOf("day");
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
  const data = buildHighlights(showings, now);
  // Never carry a count past the first showtime or a local day boundary.
  const expires = Math.min(
    now.getTime() + 60000,
    tomorrow.valueOf(),
    showings[0]?.dateTime.getTime() ?? Infinity,
  );
  highlightsByCity.set(cityId, { version, expires, data });
  return data;
}

export async function cinemaAlternatives(
  cinema: NonNullable<Awaited<ReturnType<typeof cinemaProgramme>>>,
  date?: string,
) {
  const { id, cityId, latitude, longitude } = cinema;
  const directory = await db.cinema.findMany({
    where: { cityId, id: { not: id } },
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
    ...getScheduleDayShowingFilter(parseScheduleDate(date)),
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
