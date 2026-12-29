import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  localTitleCountries,
  programmeTitle,
  providerFilmDetails,
} from "@waslaeuftin/api/internal/publicProgramme";
import {
  getScheduleWeekFilter,
  withScheduleTimeZone,
} from "@waslaeuftin/api/internal/scheduleDay";
import { MovieWeek } from "@waslaeuftin/components/movie-listing/MovieWeek";
import { MovieCover } from "@waslaeuftin/components/MovieCover";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { WatchlistButton } from "@waslaeuftin/components/WatchlistButton";
import {
  createScheduleDate,
  getScheduleTimeZone,
  parseProgrammeDate,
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
import { getEnglish } from "@waslaeuftin/lib/language-server";

type MoviePageProps = {
  params: Promise<{ movieId: string }>;
  searchParams: Promise<{ date?: string; city?: string | string[] }>;
};

async function getMovie(movieId: number) {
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
}

export async function generateMetadata({
  params,
  searchParams,
}: MoviePageProps): Promise<Metadata> {
  const movieId = listingId((await params).movieId);
  if (!movieId) notFound();
  const query = await searchParams;
  const { movie, label } = await getMovieWeek(
    movieId,
    query.date,
    ...[query.city ?? []].flat(),
  );
  const english = await getEnglish();
  return {
    ...listingMetadata(`/movie/${movieId}`, movie.showings.length > 0, query),
    title: english
      ? `${label} – Showtimes & tickets | wasläuft.in`
      : `${label} – Spielzeiten & Tickets | wasläuft.in`,
    description: english
      ? `Where is ${label} showing? Find cinemas, cities and showtimes and book tickets for your cinema visit.`
      : `Wo läuft ${label}? Finde Kinos, Städte und Spielzeiten und buche Tickets für deinen Kinobesuch.`,
  };
}

const getMovieWeek = cache(
  async (movieId: number, day: string | undefined, ...requested: string[]) => {
    const now = new Date();
    const start = parseProgrammeDate(day);
    const where = {
      movieId,
      ...getScheduleWeekFilter(now, start),
    };
    const [movie, cities] = await Promise.all([
      getMovie(movieId),
      db.city.findMany({
        where: {
          OR: [
            { slug: { in: requested } },
            { cinemas: { some: { showings: { some: where } } } },
          ],
        },
        select: { id: true, name: true, slug: true, country: true },
        orderBy: { name: "asc" },
      }),
    ]);
    const selected = cities.filter(
      (city) =>
        requested.includes(city.slug) ||
        (!requested.length && cities.length === 1),
    );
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
    const scope = selected.length ? selected : cities;
    const market = scope[0]?.country;
    const local =
      market &&
      localTitleCountries.includes(market) &&
      scope.every((city) => city.country === market);
    const source =
      cinemas[0]?.showings[0] ??
      (local && !selected.length
        ? await db.showing.findFirst({
            where,
            orderBy: { dateTime: "asc" },
            select: { id: true, rawMovieName: true },
          })
        : null);
    const name =
      local && source
        ? programmeTitle(market, source.rawMovieName, movie.name)
        : movie.name;
    const label = movieLabel({ name, tmdbMetadata: movie.tmdbMetadata });
    return {
      movie,
      label,
      now,
      start,
      cities,
      selected,
      cinemas,
      local,
      source,
    };
  },
);

export default async function MovieCities({
  params,
  searchParams,
}: MoviePageProps) {
  const movieId = listingId((await params).movieId);
  if (!movieId) notFound();
  const query = await searchParams;
  const { movie, label, now, start, cities, selected, cinemas, local, source } =
    await getMovieWeek(movieId, query.date, ...[query.city ?? []].flat());
  const english = await getEnglish();
  const first =
    source ?? (!selected.length && !local ? movie.showings[0] : undefined);
  const fallback =
    (local || !movie.tmdbMetadata) && first
      ? (await providerFilmDetails(db, [first.id])).get(first.id)
      : undefined;
  const details = local
    ? { ...fallback, runtime: fallback?.runtime ?? movie.tmdbMetadata?.runtime }
    : (movie.tmdbMetadata ?? fallback);
  const poster = movie.coverUrl ?? fallback?.posterUrl;
  const slugs = selected.map((city) => city.slug);
  // Keep the earliest local day when the selected markets straddle midnight.
  const countries = new Set(
    (selected.length ? selected : cities).map((city) => city.country),
  );
  const localDay = (country: string) =>
    scheduleDateKey(start ?? now, getScheduleTimeZone(country));
  const country =
    [...countries].sort((a, b) => localDay(a).localeCompare(localDay(b)))[0] ??
    "GERMANY";
  const firstDay = createScheduleDate(
    0,
    start ?? now,
    getScheduleTimeZone(country),
  );
  const date = scheduleDateKey(firstDay);
  const length = [...countries].some((c) => localDay(c) !== date) ? 8 : 7;
  const range = new Intl.DateTimeFormat(english ? "en-GB" : "de-DE", {
    dateStyle: "medium",
    timeZone: SCHEDULE_TIME_ZONE,
  }).formatRange(firstDay, createScheduleDate(length - 1, firstDay));
  const days = Array.from({ length }, (_, i) =>
    scheduleDateKey(createScheduleDate(i, firstDay)),
  );
  return (
    <SiteWrapper
      place={{
        kind: "movie",
        name: label,
      }}
      date={date}
      country={country}
    >
      <main className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
        {(poster ||
          details?.overview ||
          details?.genres ||
          details?.runtime ||
          details?.trailerUrl) && (
          <section
            className="flex items-start gap-4"
            aria-label={english ? "Film information" : "Filminformationen"}
          >
            {poster && (
              <MovieCover
                title={label}
                coverUrl={poster}
                external={!movie.coverUrl}
                className="w-24 shrink-0 sm:w-32"
              />
            )}
            <div className="min-w-0 space-y-2 text-sm leading-relaxed wrap-anywhere">
              <p className="text-muted-foreground font-medium">
                {[
                  details?.genres,
                  details?.runtime
                    ? `${details.runtime} ${english ? "min" : "Min."}`
                    : null,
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
                  {english ? "Watch trailer" : "Trailer ansehen"}
                </a>
              )}
            </div>
          </section>
        )}
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-lg font-bold">
            {length === 8
              ? english
                ? "7 days per cinema"
                : "7 Tage je Kino"
              : english
                ? "Compare 7 days"
                : "7 Tage im Vergleich"}{" "}
            <span className="text-muted-foreground block text-sm font-normal">
              {range}
            </span>
          </h2>
          <WatchlistButton
            movie={{
              movieId,
              name: label,
              tmdbId: movie.tmdbMovieId,
              coverUrl: movie.coverUrl,
            }}
          />
        </div>
        {cities.length === 0 ? (
          <p>
            {english
              ? "No showings listed for this week. Choose another date."
              : "Für diese Woche sind keine Vorstellungen gelistet. Wähle ein anderes Datum."}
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
                  aria-label={
                    english ? `Remove ${city.name}` : `${city.name} entfernen`
                  }
                  href={movieWeekPath(
                    movieId,
                    slugs.filter((s) => s !== city.slug),
                    start ? date : undefined,
                  )}
                >
                  {city.name} ×
                </Link>
              ),
            )}
            {cities.length > selected.length && (
              <form className="flex min-w-0 items-center gap-2" method="get">
                {start && <input type="hidden" name="date" value={date} />}
                {slugs.map((slug) => (
                  <input key={slug} type="hidden" name="city" value={slug} />
                ))}
                <select
                  required
                  name="city"
                  aria-label={english ? "Choose a city" : "Stadt wählen"}
                  defaultValue=""
                  className="bg-background min-w-0 rounded-lg border p-2"
                >
                  <option value="" disabled>
                    {english ? "Choose a city" : "Stadt wählen"}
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
                  {selected.length
                    ? english
                      ? "Add"
                      : "Hinzufügen"
                    : english
                      ? "Show"
                      : "Anzeigen"}
                </button>
              </form>
            )}
          </div>
        )}
        {selected.length > 0 && (
          <MovieWeek
            movieName={label}
            days={days}
            runtime={details?.runtime}
            entries={cinemas.map(({ country, showings, ...cinema }) => ({
              cinema,
              showings: withScheduleTimeZone(showings, country).map(
                ({ rawMovieName, ...slot }) => ({
                  ...slot,
                  rawMovieName: movieLabel({
                    name: programmeTitle(country, rawMovieName, movie.name),
                    tmdbMetadata: movie.tmdbMetadata,
                  }),
                  tags: normalizeMovieTitle(rawMovieName).tags,
                }),
              ),
            }))}
          />
        )}
        {cities.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold">
              {english ? "Daily programme by city" : "Tagesprogramm nach Stadt"}
            </summary>
            <ul className="mt-2 grid gap-2 sm:grid-cols-3">
              {cities.map((city) => (
                <li key={city.id}>
                  <Link
                    prefetch={false}
                    className="text-primary hover:underline"
                    href={`${listingPath("city", city.slug, scheduleDateKey(start ?? now, getScheduleTimeZone(city.country)))}&movieId=${movieId}`}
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
