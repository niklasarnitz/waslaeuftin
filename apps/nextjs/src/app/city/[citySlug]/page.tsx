import { type Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { MoviesByCinemaList } from "@waslaeuftin/components/MoviesByCinemaList";
import { ProgrammeBreadcrumbs } from "@waslaeuftin/components/ProgrammeBreadcrumbs";
import { ProgrammeFreshness } from "@waslaeuftin/components/ProgrammeFreshness";
import { ProgrammeHighlights } from "@waslaeuftin/components/ProgrammeHighlights";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { JsonLd } from "@waslaeuftin/components/StructuredData/JsonLd";
import { db } from "@waslaeuftin/db/client";
import { Constants } from "@waslaeuftin/globals/Constants";
import { compactCityProgramme } from "@waslaeuftin/helpers/compactCityProgramme";
import { nextCityShowing } from "@waslaeuftin/helpers/nextShowing";
import { mapUrl, programmeTitle } from "@waslaeuftin/helpers/programme";
import {
  cityHighlights,
  cityProgramme,
} from "@waslaeuftin/helpers/programmeData";
import {
  programmeBreadcrumbs,
  theaterData,
} from "@waslaeuftin/helpers/programmeStructuredData";
import {
  listingId,
  listingMetadata,
  listingPath,
  movieLabel,
} from "@waslaeuftin/helpers/seo";
import { getEnglish } from "@waslaeuftin/lib/language-server";

// Next passes dynamic segments percent-encoded, but slugs are stored decoded.
const readCitySlug = async (params: MoviesInCityProps["params"]) =>
  decodeURIComponent((await params).citySlug ?? "");

type MoviesInCityProps = {
  params: Promise<{ citySlug?: string }>;
  searchParams: Promise<{
    date?: string;
    searchQuery?: string;
    movieId?: string;
  }>;
};

export async function generateMetadata({
  params,
  searchParams,
}: MoviesInCityProps): Promise<Metadata> {
  const citySlug = await readCitySlug(params);
  const query = await searchParams;
  const { date } = query;

  const english = await getEnglish();
  const notFoundDescription = english
    ? "This page could not be found."
    : Constants["not-found"].page;
  const notFoundTitle = `${Constants.appName} - ${english ? "Error" : Constants.error} 404 - ${notFoundDescription}`;

  if (!citySlug) {
    return {
      title: notFoundTitle,
      description: notFoundDescription,
      robots: { index: false, follow: true },
    };
  }

  const city = await cityProgramme(citySlug, date, listingId(query.movieId));

  if (!city) {
    return {
      title: notFoundTitle,
      description: notFoundDescription,
      robots: { index: false, follow: true },
    };
  }

  const nextShowing = await nextCityShowing(city.id);

  return {
    ...listingMetadata(listingPath("city", city.slug), !!nextShowing, query),
    title: programmeTitle(city.name, date, new Date(), city.country, english),
    description: english
      ? `Compare films and showtimes at ${city.cinemas.length} cinemas in ${city.name}. Discover tonight's films, original versions and upcoming showings with ticket links.`
      : `Vergleiche Filme und Spielzeiten in ${city.cinemas.length} Kinos in ${city.name}. Entdecke Abendvorstellungen, Originalfassungen und das kommende Programm mit Ticketlinks.`,
  };
}

export default async function MoviesInCity({
  params,
  searchParams,
}: MoviesInCityProps) {
  const citySlug = await readCitySlug(params);
  const decodedParams = await searchParams;

  if (!citySlug) {
    notFound();
  }

  const movieId = listingId(decodedParams.movieId);
  const city = await cityProgramme(citySlug, decodedParams.date, movieId);

  if (!city) {
    notFound();
  }

  const movie = movieId
    ? (city.cinemas
        .flatMap((cinema) => cinema.movies)
        .find((film) => film.movieId === movieId) ??
      (await db.movie.findUnique({
        where: { id: movieId },
        select: { name: true, tmdbMetadata: { select: { releaseDate: true } } },
      })))
    : null;
  if (decodedParams.movieId && !movie) notFound();
  const english = await getEnglish();
  const highlights = movie
    ? null
    : await cityHighlights(city.id, city.cinemas, city.country);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: city.cinemas.map((cinema, index) => ({
      "@type": "ListItem",
      position: index + 1,
      item: theaterData(cinema, city),
    })),
  };

  return (
    <SiteWrapper
      country={city.country}
      place={{ kind: "city", name: city.name }}
      date={decodedParams.date}
    >
      <JsonLd data={jsonLd} />
      <JsonLd data={programmeBreadcrumbs(city, undefined, english)} />
      <main className="mx-auto w-full max-w-[1200px]">
        <section className="px-3 py-4 sm:px-4 sm:py-6 md:px-6 md:py-8">
          <ProgrammeBreadcrumbs
            english={english}
            city={city}
            date={decodedParams.date}
          />
          {movie && (
            <p className="my-4">
              Film: <strong>{movieLabel(movie)}</strong> ·{" "}
              <Link
                className="underline"
                href={listingPath("city", city.slug, decodedParams.date)}
              >
                {english ? "Show all films" : "Alle Filme anzeigen"}
              </Link>
            </p>
          )}
          <MoviesByCinemaList
            country={city.country}
            city={compactCityProgramme(city)}
            date={decodedParams.date}
          />
          {highlights && (
            <ProgrammeHighlights
              english={english}
              city={city.name}
              highlights={highlights}
            />
          )}
          <details className="border-border/60 mt-4 border-t pt-4">
            <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm font-medium">
              {english
                ? "Cinemas and programme updates"
                : "Kinos und Programmstand"}{" "}
              ({city.cinemas.length})
            </summary>
            <nav
              aria-label={
                english ? "Cinemas in this city" : "Kinos in dieser Stadt"
              }
              className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3"
            >
              {city.cinemas.map((cinema) => (
                <div key={cinema.id} className="flex flex-col gap-1">
                  <Link
                    href={listingPath(
                      "cinema",
                      cinema.slug,
                      decodedParams.date,
                      cinema.id,
                    )}
                    className="underline"
                  >
                    {cinema.name}
                  </Link>
                  <a
                    href={mapUrl({ ...cinema, city })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-muted-foreground text-xs underline"
                  >
                    {english ? "Map" : "Karte"}
                  </a>
                  <ProgrammeFreshness
                    english={english}
                    country={cinema.country}
                    updated={cinema.lastFetchedAt}
                  />
                </div>
              ))}
            </nav>
          </details>
        </section>
      </main>
    </SiteWrapper>
  );
}
