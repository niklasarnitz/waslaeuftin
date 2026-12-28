import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { providerFilmDetails } from "@waslaeuftin/api/internal/publicProgramme";
import { getScheduleDayShowingFilter } from "@waslaeuftin/api/internal/scheduleDay";
import { MovieCover } from "@waslaeuftin/components/MovieCover";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { db } from "@waslaeuftin/db/client";
import {
  listingId,
  listingMetadata,
  listingPath,
  movieLabel,
} from "@waslaeuftin/helpers/seo";

type MoviePageProps = {
  params: Promise<{ movieId: string }>;
  searchParams: Promise<{ date?: string }>;
};

const getMovie = cache(async (movieId: number) => {
  const movie = await db.movie.findUnique({
    where: { id: movieId },
    select: {
      name: true,
      coverUrl: true,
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
  const { date } = await searchParams;
  const [movie, cities] = await Promise.all([
    getMovie(movieId),
    db.city.findMany({
      where: {
        cinemas: {
          some: {
            showings: {
              some: {
                movieId,
                dateTime: { gt: new Date() },
                ...getScheduleDayShowingFilter(
                  date ? new Date(date) : undefined,
                ),
              },
            },
          },
        },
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
  const query = new URLSearchParams({ movieId: String(movieId) });
  if (date) query.set("date", date);
  return (
    <SiteWrapper
      place={{
        kind: "movie",
        name: movieLabel(movie),
      }}
      date={date}
    >
      <main className="mx-auto max-w-2xl space-y-5 p-5">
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
        {cities.length ? (
          <>
            <p>Wähle eine Stadt für die Spielzeiten.</p>
            <ul>
              {cities.map((city) => (
                <li key={city.id}>
                  <Link
                    className="hover:bg-accent block rounded-lg border p-3 font-medium"
                    href={`${listingPath("city", city.slug)}?${query.toString()}`}
                  >
                    {city.name}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>Keine Vorstellungen an diesem Tag. Wähle ein anderes Datum.</p>
        )}
      </main>
    </SiteWrapper>
  );
}
