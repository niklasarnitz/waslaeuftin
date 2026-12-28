import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { providerFilmDetails } from "@waslaeuftin/api/internal/publicProgramme";
import {
  getScheduleDayRange,
  withScheduleTimeZone,
} from "@waslaeuftin/api/internal/scheduleDay";
import { MovieWeek } from "@waslaeuftin/components/movie-listing/MovieWeek";
import { MovieCover } from "@waslaeuftin/components/MovieCover";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { WatchlistButton } from "@waslaeuftin/components/WatchlistButton";
import {
  createScheduleDate,
  parseScheduleDate,
  SCHEDULE_TIME_ZONE,
  scheduleDateKey,
} from "@waslaeuftin/core/date";
import { normalizeMovieTitle } from "@waslaeuftin/core/titleNormalization";
import { db } from "@waslaeuftin/db/client";
import {
  listingId,
  listingMetadata,
  listingPath,
  movieLabel,
  movieWeekPath,
} from "@waslaeuftin/helpers/seo";

type MoviePageProps = {
  params: Promise<{ movieId: string }>;
  searchParams: Promise<{ date?: string; city?: string | string[] }>;
};

const getMovie = cache(async (movieId: number) => {
  const movie = await db.movie.findUnique({
    where: { id: movieId },
    select: {
      name: true,
      coverUrl: true,
      tmdbMovieId: true,
      tmdbMetadata: {
        select: {
          releaseDate: true,
          overview: true,
          runtime: true,
          genres: true,
          trailerUrl: true,
        },
      },
      showings: {
        where: { isListed: true, dateTime: { gt: new Date() } },
        // Prisma otherwise orders by ID for take, bypassing the movie/time index.
        orderBy: { dateTime: "asc" },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (!movie) notFound();
  return movie;
});

export async function generateMetadata({
  params,
  searchParams,
}: MoviePageProps): Promise<Metadata> {
  const movieId = listingId((await params).movieId);
  if (!movieId) notFound();
  const movie = await getMovie(movieId);
  const label = movieLabel(movie);
  return {
    ...listingMetadata(
      `/movie/${movieId}`,
      movie.showings.length > 0,
      await searchParams,
    ),
    title: `${label} – Spielzeiten & Tickets | wasläuft.in`,
    description: `Wo läuft ${label}? Finde Kinos, Städte und Spielzeiten und buche Tickets für deinen Kinobesuch.`,
  };
}

export default async function MovieCities({
  params,
  searchParams,
}: MoviePageProps) {
  const movieId = listingId((await params).movieId);
  if (!movieId) notFound();
  const query = await searchParams;
  const now = new Date();
  const start = parseScheduleDate(query.date) ?? now;
  const date = scheduleDateKey(start);
  const range = new Intl.DateTimeFormat("de-DE", {
    dateStyle: "medium",
    timeZone: SCHEDULE_TIME_ZONE,
  }).formatRange(start, createScheduleDate(6, start));
  const days = Array.from({ length: 7 }, (_, i) =>
    scheduleDateKey(createScheduleDate(i, start)),
  );
  const where = {
    movieId,
    isListed: true,
    dateTime: {
      gt: now,
      gte: getScheduleDayRange(start, SCHEDULE_TIME_ZONE).gte,
      lt: getScheduleDayRange(createScheduleDate(7, start), SCHEDULE_TIME_ZONE)
        .gte,
    },
  };
  const requested = [query.city ?? []].flat();
  const [movie, cities] = await Promise.all([
    getMovie(movieId),
    db.city.findMany({
      where: {
        OR: [
          { slug: { in: requested } },
          { cinemas: { some: { showings: { some: where } } } },
        ],
      },
      select: { id: true, name: true, slug: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const first = movie.showings[0];
  const fallback =
    !movie.tmdbMetadata && first
      ? (await providerFilmDetails(db, [first.id])).get(movieId)
      : undefined;
  const details = movie.tmdbMetadata ?? fallback;
  const poster = movie.coverUrl ?? fallback?.posterUrl;
  const selected = cities.filter(
    (city) =>
      requested.includes(city.slug) ||
      (!requested.length && cities.length === 1),
  );
  const slugs = selected.map((city) => city.slug);
  const cinemas = selected.length
    ? await db.cinema.findMany({
        where: {
          cityId: { in: selected.map((city) => city.id) },
          showings: { some: where },
        },
        select: {
          id: true,
          name: true,
          slug: true,
          country: true,
          city: { select: { name: true, slug: true } },
          showings: {
            where,
            orderBy: { dateTime: "asc" },
            select: {
              id: true,
              dateTime: true,
              bookingUrl: true,
              rawMovieName: true,
              showingAdditionalData: true,
            },
          },
        },
        orderBy: { name: "asc" },
      })
    : [];
  return (
    <SiteWrapper
      place={{
        kind: "movie",
        name: movieLabel(movie),
      }}
      date={date}
    >
      <main className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
        {(poster ||
          details?.overview ||
          details?.genres ||
          details?.runtime ||
          details?.trailerUrl) && (
          <section
            className="flex items-start gap-4"
            aria-label="Filminformationen"
          >
            {poster && (
              <MovieCover
                title={movie.name}
                coverUrl={poster}
                external={!movie.coverUrl}
                className="w-24 shrink-0 sm:w-32"
              />
            )}
            <div className="min-w-0 space-y-2 text-sm leading-relaxed wrap-anywhere">
              <p className="text-muted-foreground font-medium">
                {[
                  details?.genres,
                  details?.runtime ? `${details.runtime} Min.` : null,
                  fallback?.certification,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {details?.overview && <p>{details.overview}</p>}
              {details?.trailerUrl && (
                <a
                  className="text-primary inline-block font-semibold hover:underline"
                  href={details.trailerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Trailer ansehen
                </a>
              )}
            </div>
          </section>
        )}
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-lg font-bold">
            7 Tage im Vergleich{" "}
            <span className="text-muted-foreground block text-sm font-normal">
              {range}
            </span>
          </h2>
          <WatchlistButton
            movie={{
              movieId,
              name: movieLabel(movie),
              tmdbId: movie.tmdbMovieId,
              coverUrl: movie.coverUrl,
            }}
          />
        </div>
        {cities.length === 0 ? (
          <p>
            Für diese Woche sind keine Vorstellungen gelistet. Wähle ein anderes
            Datum.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {selected.map((city) =>
              cities.length === 1 ? (
                <strong key={city.id}>{city.name}</strong>
              ) : (
                <Link
                  key={city.id}
                  prefetch={false}
                  className="bg-primary text-primary-foreground rounded-full px-3 py-2 font-semibold"
                  aria-label={`${city.name} entfernen`}
                  href={movieWeekPath(
                    movieId,
                    slugs.filter((s) => s !== city.slug),
                    date,
                  )}
                >
                  {city.name} ×
                </Link>
              ),
            )}
            {cities.length > selected.length && (
              <form className="flex min-w-0 items-center gap-2" method="get">
                <input type="hidden" name="date" value={date} />
                {slugs.map((slug) => (
                  <input key={slug} type="hidden" name="city" value={slug} />
                ))}
                <select
                  required
                  name="city"
                  aria-label="Stadt wählen"
                  defaultValue=""
                  className="bg-background min-w-0 rounded-lg border p-2"
                >
                  <option value="" disabled>
                    Stadt wählen
                  </option>
                  {cities
                    .filter((c) => !slugs.includes(c.slug))
                    .map((c) => (
                      <option key={c.id} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                </select>
                <button className="hover:bg-muted rounded-lg border p-2 font-medium">
                  {selected.length ? "Hinzufügen" : "Anzeigen"}
                </button>
              </form>
            )}
          </div>
        )}
        {selected.length > 0 && (
          <MovieWeek
            movieName={movieLabel(movie)}
            days={days}
            runtime={details?.runtime}
            entries={cinemas.map(({ country, showings, ...cinema }) => ({
              cinema,
              showings: withScheduleTimeZone(showings, country).map(
                ({ rawMovieName, ...slot }) => ({
                  ...slot,
                  tags: normalizeMovieTitle(rawMovieName).tags,
                }),
              ),
            }))}
          />
        )}
        {cities.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold">
              Tagesprogramm nach Stadt
            </summary>
            <ul className="mt-2 grid gap-2 sm:grid-cols-3">
              {cities.map((city) => (
                <li key={city.id}>
                  <Link
                    prefetch={false}
                    className="text-primary hover:underline"
                    href={`${listingPath("city", city.slug, date)}&movieId=${movieId}`}
                  >
                    {city.name}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        )}
      </main>
    </SiteWrapper>
  );
}
