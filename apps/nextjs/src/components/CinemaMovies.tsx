"use client";

import { useMemo } from "react";

import type { compactCinemaProgramme } from "@waslaeuftin/helpers/compactMovieProgramme";
import type { cinemaAlternatives } from "@waslaeuftin/helpers/programmeData";
import { NearbyScreenings } from "@waslaeuftin/components/movie-listing/NearbyScreenings";
import { ProgrammeResults } from "@waslaeuftin/components/movie-listing/ProgrammeResults";
import { ShowingFilterBar } from "@waslaeuftin/components/ShowingFilterBar";
import { groupMoviesByTitle } from "@waslaeuftin/core";
import { programmeDayLabel } from "@waslaeuftin/helpers/programme";
import { cinemaPreferenceScore } from "@waslaeuftin/helpers/programmePreferences";
import { listingPath } from "@waslaeuftin/helpers/seo";
import { useProgramme } from "@waslaeuftin/hooks/useProgramme";
import { useEnglish } from "@waslaeuftin/lib/language";

export type CinemaMoviesProps = {
  nearby?: Awaited<ReturnType<typeof cinemaAlternatives>>["nearby"];
  date?: string;
  country?: string;
  cinema: ReturnType<typeof compactCinemaProgramme>;
};

export const CinemaMovies = ({
  cinema,
  date,
  nearby,
  country = "GERMANY",
}: CinemaMoviesProps) => {
  const english = useEnglish();
  const cinemas = useMemo(
    () => [
      {
        ...cinema,
        distanceKm: null,
        href: listingPath("cinema", cinema.slug, date, cinema.id),
      },
    ],
    [cinema, date],
  );
  const programme = useProgramme(cinemas, { applyExclusions: false });
  const { movies, showingsCount, exclusions, filters, preferences } = programme;
  const alternatives = useMemo(() => {
    const neighbours = (nearby ?? [])
      .filter((venue) => !exclusions.some((choice) => choice.id === venue.id))
      .map(({ showings, ...venue }) => ({
        ...venue,
        movies: cinema.movies.flatMap((film) => {
          const slots = showings.filter(
            (showing) => showing.movieId === film.movieId,
          );
          return slots.length ? [{ ...film, showings: slots }] : [];
        }),
      }));
    const grouped = groupMoviesByTitle(neighbours, { filters });
    for (const film of grouped) {
      film.cinemas.sort(
        (a, b) =>
          cinemaPreferenceScore(b, preferences) -
          cinemaPreferenceScore(a, preferences),
      );
    }
    return new Map(grouped.map((film) => [film.movieId!, film]));
  }, [cinema.movies, nearby, exclusions, filters, preferences]);
  const unmatched = [...alternatives.values()].filter(
    (film) => !movies.some((movie) => movie.movieId === film.movieId),
  );
  const isExcluded = programme.exclusions.some(({ id }) => id === cinema.id);

  return (
    <div>
      {/* The page heading already names the place and day. */}
      <h2 className="sr-only">
        {english ? "Programme at" : "Programm im"} {cinema.name}
      </h2>
      <p role="status" className="text-muted-foreground mb-3 text-sm">
        {movies.length}{" "}
        {english
          ? movies.length === 1
            ? "film"
            : "films"
          : movies.length === 1
            ? "Film"
            : "Filme"}
        {" · "}
        {showingsCount}{" "}
        {english
          ? showingsCount === 1
            ? "showing"
            : "showings"
          : showingsCount === 1
            ? "Vorstellung"
            : "Vorstellungen"}{" "}
        {programmeDayLabel(date, country, undefined, true, english)}
      </p>
      <ShowingFilterBar programme={programme} country={country} />
      {isExcluded && (
        <p className="border-border text-muted-foreground mt-3 rounded-xl border border-dashed px-3 py-2 text-sm">
          {english
            ? "You have hidden this cinema. It does not appear in other lists."
            : "Du hast dieses Kino ausgeblendet. In anderen Listen erscheint es nicht."}{" "}
          <button
            type="button"
            onClick={() => programme.toggleExclusion(cinema)}
            className="text-primary focus-visible:ring-ring min-h-8 rounded-md font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            {english ? "Show again" : "Wieder einblenden"}
          </button>
        </p>
      )}
      <div className="mt-4">
        <ProgrammeResults
          programme={programme}
          date={date}
          alternatives={alternatives}
        />
      </div>
      {unmatched.length > 0 && (
        <section className="mt-5 space-y-3">
          <h3 className="font-bold">
            {english
              ? "Matching showings only at other cinemas"
              : "Nur in anderen Kinos passend"}
          </h3>
          {unmatched.map((film) => (
            <NearbyScreenings
              key={film.movieId}
              film={film}
              date={date}
              preferences={preferences}
              expanded={!movies.length}
              showTitle
            />
          ))}
        </section>
      )}
    </div>
  );
};
