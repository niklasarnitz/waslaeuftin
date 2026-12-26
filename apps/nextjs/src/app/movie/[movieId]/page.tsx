import Link from "next/link";
import { notFound } from "next/navigation";

import { getScheduleDayShowingFilter } from "@waslaeuftin/api/internal/scheduleDay";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { db } from "@waslaeuftin/db/client";
import { listingId, listingPath, movieLabel } from "@waslaeuftin/helpers/seo";

export default async function MovieCities({
  params,
  searchParams,
}: {
  params: Promise<{ movieId: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  const movieId = listingId((await params).movieId);
  if (!movieId) notFound();
  const { date } = await searchParams;
  const [movie, cities] = await Promise.all([
    db.movie.findUnique({
      where: { id: movieId },
      select: { name: true, tmdbMetadata: { select: { releaseDate: true } } },
    }),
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
  if (!movie) notFound();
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
