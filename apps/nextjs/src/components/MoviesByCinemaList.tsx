"use client";

import { useMemo } from "react";

import type { compactCityProgramme } from "@waslaeuftin/helpers/compactCityProgramme";
import { ProgrammeResults } from "@waslaeuftin/components/movie-listing/ProgrammeResults";
import { ShowingFilterBar } from "@waslaeuftin/components/ShowingFilterBar";
import { programmeDayLabel } from "@waslaeuftin/helpers/programme";
import { listingPath } from "@waslaeuftin/helpers/seo";
import { useProgramme } from "@waslaeuftin/hooks/useProgramme";
import { useEnglish } from "@waslaeuftin/lib/language";

export type MoviesByCinemaListProps = {
  city: ReturnType<typeof compactCityProgramme>;
  date?: string;
  country?: string;
};

export const MoviesByCinemaList = ({
  city,
  date,
  country = "GERMANY",
}: MoviesByCinemaListProps) => {
  const english = useEnglish();
  const cinemas = useMemo(
    () =>
      city.cinemas.map((cinema) => ({
        id: cinema.id,
        slug: cinema.slug,
        name: cinema.name,
        city: { slug: city.slug, name: city.name },
        distanceKm: null,
        href: listingPath("cinema", cinema.slug, date, cinema.id),
        movies: cinema.movies.map((movie) => ({
          ...movie,
          tmdbMetadata: city.movieMetadata[movie.movieId] ?? null,
        })),
      })),
    [city.cinemas, city.name, city.slug, city.movieMetadata, date],
  );
  const programme = useProgramme(cinemas);
  const { movies, showingsCount, selectedIds } = programme;
  const cinemasWithProgramme = new Set(
    movies.flatMap((movie) => movie.cinemas.map((entry) => entry.cinema.id)),
  ).size;

  return (
    <div>
      {/* The page heading already names the place and day. */}
      <h2 className="sr-only">
        {english ? "Programme in" : "Programm in"} {city.name}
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
        {" · "}
        {cinemas.length}{" "}
        {english
          ? cinemas.length === 1
            ? "cinema listed"
            : "cinemas listed"
          : cinemas.length === 1
            ? "Kino im Verzeichnis"
            : "Kinos im Verzeichnis"}
        {selectedIds.length > 0 &&
          `, ${selectedIds.length} ${english ? "selected" : "ausgewählt"}`}
        {", "}
        {cinemasWithProgramme} {english ? "with showings" : "mit Programm"}
      </p>
      <ShowingFilterBar programme={programme} country={country} />
      <div className="mt-4">
        <ProgrammeResults programme={programme} date={date} />
      </div>
    </div>
  );
};
