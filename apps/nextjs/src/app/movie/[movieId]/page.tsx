import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getScheduleDayShowingFilter } from "@waslaeuftin/api/internal/scheduleDay";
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
      tmdbMetadata: { select: { releaseDate: true } },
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
