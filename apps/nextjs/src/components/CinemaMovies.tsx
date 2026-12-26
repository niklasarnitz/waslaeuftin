"use client";

import { ArrowUpDown, Film } from "lucide-react";

import type { ListingCinema } from "@waslaeuftin/core";
import type { compactCinemaProgramme } from "@waslaeuftin/helpers/compactMovieProgramme";
import { MovieCard } from "@waslaeuftin/components/movie-listing/MovieCard";
import { groupMoviesByTitle } from "@waslaeuftin/core";
import { listingPath } from "@waslaeuftin/helpers/seo";
import { getDateString } from "@waslaeuftin/helpers/similarity/getDateString";
import { useSortPreference } from "@waslaeuftin/hooks/useSortPreference";

export type CinemaMoviesProps = {
  date?: string;
  cinema: ReturnType<typeof compactCinemaProgramme>;
};

export const CinemaMovies = ({ cinema, date }: CinemaMoviesProps) => {
  const [sortBy, setSortBy] = useSortPreference("popularity");

  const normalizedCinema: ListingCinema & {
    movies: typeof cinema.movies;
  } = {
    id: cinema.id,
    slug: cinema.slug,
    name: cinema.name,
    city: cinema.city ?? undefined,
    distanceKm: null,
    href: listingPath("cinema", cinema.slug, date, cinema.id),
    movies: cinema.movies,
  };

  const groupedMovies = groupMoviesByTitle([normalizedCinema], {
    sortBy,
  });

  let totalShowings = 0;
  for (const movie of groupedMovies) {
    totalShowings += movie.showingsCount;
  }

  if (groupedMovies.length === 0) {
    return (
      <div className="border-border text-muted-foreground rounded-xl border border-dashed px-4 py-6 text-sm">
        Für den ausgewählten Tag wurden keine Vorstellungen gefunden.
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-[11px] sm:gap-2 sm:text-xs">
          <span className="border-border/80 bg-background/80 rounded-full border px-2 py-0.5 sm:px-2.5 sm:py-1">
            {groupedMovies.length}{" "}
            {groupedMovies.length === 1 ? "Film" : "Filme"}
          </span>
          <span className="border-border/80 bg-background/80 rounded-full border px-2 py-0.5 sm:px-2.5 sm:py-1">
            {totalShowings}{" "}
            {totalShowings === 1 ? "Vorstellung" : "Vorstellungen"}{" "}
            {getDateString(date ?? new Date().toISOString())}
          </span>
        </div>

        <div className="text-muted-foreground ml-auto flex items-center gap-1.5 text-xs font-semibold">
          <ArrowUpDown className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Sortierung:</span>
          <select
            aria-label="Filme sortieren"
            value={sortBy}
            onChange={(event) =>
              setSortBy(event.target.value === "name" ? "name" : "popularity")
            }
            className="bg-background border-border focus-visible:ring-ring min-h-9 rounded-lg border px-2 text-xs focus-visible:ring-2 focus-visible:outline-none"
          >
            <option value="popularity">Beliebtheit</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-3 flex flex-col gap-1 sm:mb-4 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
          <h3 className="inline-flex items-center gap-2 text-base font-bold tracking-tight sm:text-lg md:text-xl">
            <Film className="text-primary h-4 w-4" />
            Filme im {cinema.name}
          </h3>
          <span className="text-muted-foreground text-xs">
            Sortiert nach {sortBy === "popularity" ? "Beliebtheit" : "Name"}
          </span>
        </div>

        <div className="space-y-3">
          {groupedMovies.map((movie, index) => (
            <MovieCard
              key={movie.movieId}
              movie={movie}
              date={date}
              eagerCover={index === 0}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
