import { type Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { CinemaMovies } from "@waslaeuftin/components/CinemaMovies";
import { TicketLink } from "@waslaeuftin/components/movie-listing/TicketLink";
import { ProgrammeBreadcrumbs } from "@waslaeuftin/components/ProgrammeBreadcrumbs";
import { ProgrammeFreshness } from "@waslaeuftin/components/ProgrammeFreshness";
import { SiteWrapper } from "@waslaeuftin/components/SiteWrapper";
import { JsonLd } from "@waslaeuftin/components/StructuredData/JsonLd";
import { Constants } from "@waslaeuftin/globals/Constants";
import { compactCinemaProgramme } from "@waslaeuftin/helpers/compactMovieProgramme";
import { nextCinemaShowing } from "@waslaeuftin/helpers/nextShowing";
import {
  mapUrl,
  programmeProviders,
  programmeTitle,
  ticketSource,
} from "@waslaeuftin/helpers/programme";
import {
  cinemaAlternatives,
  cinemaProgramme,
} from "@waslaeuftin/helpers/programmeData";
import {
  programmeBreadcrumbs,
  theaterData,
} from "@waslaeuftin/helpers/programmeStructuredData";
import {
  listingId,
  listingMetadata,
  listingPath,
  SITE_URL,
} from "@waslaeuftin/helpers/seo";
import { getEnglish } from "@waslaeuftin/lib/language-server";

type CinemaPageProps = {
  params: Promise<{ cinemaSlug: string; cinemaId: string }>;
  searchParams: Promise<{ date?: string; searchQuery?: string }>;
};

export async function generateMetadata({
  params,
  searchParams,
}: CinemaPageProps): Promise<Metadata> {
  const { cinemaSlug, cinemaId } = await params;
  const query = await searchParams;
  const { date } = query;

  const english = await getEnglish();
  const notFoundDescription = english
    ? "This page could not be found."
    : Constants["not-found"].page;
  const notFoundTitle = `${Constants.appName} - ${english ? "Error" : Constants.error} 404 - ${notFoundDescription}`;

  const id = listingId(cinemaId);
  const cinema = id && (await cinemaProgramme(id, cinemaSlug, date));

  if (!cinema) {
    return {
      title: notFoundTitle,
      description: notFoundDescription,
      robots: { index: false, follow: true },
    };
  }

  const city = cinema.city;

  const nextShowing = await nextCinemaShowing(cinema.id);

  return {
    ...listingMetadata(
      listingPath("cinema", cinema.slug, undefined, cinema.id),
      !!nextShowing,
      query,
    ),
    title: programmeTitle(
      `${cinema.name} in ${city.name}`,
      date,
      new Date(),
      cinema.country,
      english,
    ),
    description: english
      ? `Cinema programme at ${cinema.name} in ${city.name}: films, showtimes and tickets for your cinema visit.`
      : `Kinoprogramm im ${cinema.name}${city ? ` in ${city.name}` : ""}: Filme, Spielzeiten und Tickets für deinen Kinobesuch.`,
  };
}

export default async function CinemaPage({
  params,
  searchParams,
}: CinemaPageProps) {
  const { cinemaSlug, cinemaId } = await params;
  const decodedParams = await searchParams;
  const id = listingId(cinemaId);
  const cinema =
    id && (await cinemaProgramme(id, cinemaSlug, decodedParams.date));

  if (!cinema) {
    notFound();
  }
  // Next passes dynamic segments percent-encoded; comparing them undecoded would
  // redirect every slug with an umlaut to itself.
  if (id !== cinema.id || decodeURIComponent(cinemaSlug) !== cinema.slug)
    permanentRedirect(
      listingPath("cinema", cinema.slug, decodedParams.date, cinema.id),
    );

  const [nextShowing, { directory, nearby }] = await Promise.all([
    nextCinemaShowing(cinema.id),
    cinemaAlternatives(cinema, decodedParams.date),
  ]);
  const source = ticketSource(
    cinema.movies
      .flatMap((movie) => movie.showings)
      .find((showing) => showing.bookingUrl)?.bookingUrl ??
      nextShowing?.bookingUrl,
  );
  const theater = theaterData(cinema, cinema.city);
  const providers = programmeProviders(cinema);
  const english = await getEnglish();

  const jsonLd = {
    "@context": "https://schema.org",
    ...theater,
    event: cinema.movies.flatMap((movie) =>
      movie.showings
        .filter((showing) => showing.dateTime >= new Date())
        .map((showing) => ({
          "@type": "ScreeningEvent",
          name: movie.name,
          startDate: showing.dateTime.toISOString(),
          eventStatus: "https://schema.org/EventScheduled",
          eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
          url:
            showing.bookingUrl ||
            `${SITE_URL}${listingPath("cinema", cinema.slug, undefined, cinema.id)}`,
          location: theater,
          workPresented: {
            "@type": "Movie",
            name: movie.name,
            ...(movie.coverUrl ? { image: movie.coverUrl } : {}),
          },
        })),
    ),
  };

  return (
    <SiteWrapper
      country={cinema.country}
      place={{ kind: "cinema", name: cinema.name }}
      date={decodedParams.date}
    >
      <JsonLd data={jsonLd} />
      <JsonLd data={programmeBreadcrumbs(cinema.city, cinema, english)} />
      <main className="mx-auto w-full max-w-[1200px]">
        <section className="px-3 py-4 sm:px-4 sm:py-6 md:px-6 md:py-8">
          <ProgrammeBreadcrumbs
            english={english}
            city={cinema.city}
            cinema={cinema}
            date={decodedParams.date}
          />
          <CinemaMovies
            country={cinema.country}
            nearby={nearby}
            cinema={compactCinemaProgramme(cinema)}
            date={decodedParams.date}
          />
          <details className="border-border/60 mt-6 border-t pt-4">
            <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm font-medium">
              {english
                ? "About the cinema and this programme"
                : "Über das Kino und dieses Programm"}
            </summary>
            <div className="mt-3 flex flex-col gap-2">
              <ProgrammeFreshness
                english={english}
                country={cinema.country}
                updated={cinema.lastFetchedAt}
              />
              {providers.length > 0 && (
                <p className="text-muted-foreground text-xs">
                  {english ? "Programme providers:" : "Programmanbieter:"}{" "}
                  {providers.join(", ")}
                </p>
              )}
              <p className="text-sm">
                <a
                  href={mapUrl(cinema)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  {english
                    ? "View cinema on the map"
                    : "Kino auf der Karte anzeigen"}
                </a>
                {source && (
                  <>
                    {" "}
                    ·{" "}
                    <TicketLink
                      placement="source"
                      href={source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      {english ? "Ticket source:" : "Ticketquelle:"}{" "}
                      {source.name}
                    </TicketLink>
                  </>
                )}
              </p>
              {directory.length > 0 && (
                <nav
                  aria-label={
                    english
                      ? "Other cinemas in this city"
                      : "Weitere Kinos in dieser Stadt"
                  }
                  className="text-muted-foreground flex flex-wrap gap-3 text-xs"
                >
                  <span>
                    {english ? "Other cinemas in" : "Weitere Kinos in"}{" "}
                    {cinema.city.name}:
                  </span>
                  {directory.map((other) => (
                    <Link
                      key={other.id}
                      href={listingPath(
                        "cinema",
                        other.slug,
                        decodedParams.date,
                        other.id,
                      )}
                      className="underline"
                    >
                      {other.name}
                    </Link>
                  ))}
                </nav>
              )}
            </div>
          </details>
        </section>
      </main>
    </SiteWrapper>
  );
}
