"use client";

import type { ListingMovieCard } from "@waslaeuftin/core";
import type { Programme } from "@waslaeuftin/hooks/useProgramme";
import { MovieCard } from "@waslaeuftin/components/movie-listing/MovieCard";
import { ScreeningTimeline } from "@waslaeuftin/components/movie-listing/ScreeningTimeline";
import { FinishTimeNote } from "@waslaeuftin/components/movie-listing/ShowingTimePill";
import { displayMetadata } from "@waslaeuftin/core";
import { useEnglish } from "@waslaeuftin/lib/language";

export const ProgrammeResults = ({
  alternatives,
  programme,
  date,
}: {
  alternatives?: Map<number, ListingMovieCard>;
  programme: Programme;
  date?: string | null;
}) => {
  const english = useEnglish();
  const { movies, view, hasFilters, reset, preferences } = programme;

  // The preference controls already explain how to restore these cinemas.
  if (programme.cinemas.length && !programme.visibleCinemas.length) return null;

  const showEstimate =
    movies.some((movie) => (displayMetadata(movie)?.runtime ?? 0) > 0) ||
    (alternatives &&
      [...alternatives.values()].some(
        (movie) => (displayMetadata(movie)?.runtime ?? 0) > 0,
      ));
  if (movies.length === 0)
    return (
      <div className="space-y-3">
        <div className="border-border text-muted-foreground rounded-xl border border-dashed px-4 py-5 text-sm">
          <p>
            {hasFilters
              ? english
                ? "No showings found for these filters."
                : "Keine Vorstellungen für diese Filter."
              : english
                ? "No showings found for the selected day."
                : "Für den ausgewählten Tag wurden keine Vorstellungen gefunden."}
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={reset}
              className="text-primary focus-visible:ring-ring mt-1 min-h-8 rounded-md font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
            >
              {english ? "Reset filters" : "Filter zurücksetzen"}
            </button>
          )}
        </div>
        {showEstimate && <FinishTimeNote />}
      </div>
    );

  const cities = [
    ...new Set(
      programme.cinemas.flatMap(({ city }) => (city ? [city.slug] : [])),
    ),
  ];
  return (
    <div className="space-y-3">
      {showEstimate && <FinishTimeNote />}
      {view === "times" ? (
        <ScreeningTimeline
          alternatives={alternatives}
          cities={cities}
          movies={movies}
          date={date}
          preferences={preferences}
        />
      ) : (
        movies.map((movie, index) => (
          <MovieCard
            alternative={
              movie.movieId ? alternatives?.get(movie.movieId) : undefined
            }
            cities={cities}
            key={movie.movieId ?? movie.name}
            movie={movie}
            date={date}
            eagerCover={index === 0}
            preferences={preferences}
          />
        ))
      )}
    </div>
  );
};
