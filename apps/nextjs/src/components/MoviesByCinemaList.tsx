"use client";

import { useMemo } from "react";

import type { compactCityProgramme } from "@waslaeuftin/helpers/compactCityProgramme";
import { ProgrammeResults } from "@waslaeuftin/components/movie-listing/ProgrammeResults";
import { ShowingFilterBar } from "@waslaeuftin/components/ShowingFilterBar";
import { listingPath } from "@waslaeuftin/helpers/seo";
import { getDateString } from "@waslaeuftin/helpers/similarity/getDateString";
import { useProgramme } from "@waslaeuftin/hooks/useProgramme";

export type MoviesByCinemaListProps = {
  city: ReturnType<typeof compactCityProgramme>;
  date?: string;
};

export const MoviesByCinemaList = ({ city, date }: MoviesByCinemaListProps) => {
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
      <h2 className="sr-only">Programm in {city.name}</h2>
      <p role="status" className="text-muted-foreground mb-3 text-sm">
        {movies.length} {movies.length === 1 ? "Film" : "Filme"}
        {" · "}
        {showingsCount} {showingsCount === 1 ? "Vorstellung" : "Vorstellungen"}{" "}
        {getDateString(date ?? new Date().toISOString())}
        {" · "}
        {cinemas.length} {cinemas.length === 1 ? "Kino" : "Kinos"} im
        Verzeichnis
        {selectedIds.length > 0 && `, ${selectedIds.length} ausgewählt`}
        {", "}
        {cinemasWithProgramme} mit Programm
      </p>
      <ShowingFilterBar programme={programme} />
      <div className="mt-4">
        <ProgrammeResults programme={programme} date={date} />
      </div>
    </div>
  );
};
