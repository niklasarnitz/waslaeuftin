import type { RouterOutputs } from "@waslaeuftin/api";
import { groupMoviesByTitle } from "@waslaeuftin/core/movieGrouping";

type NearbyCinema = RouterOutputs["cinemas"]["getNearbyCinemas"][number];

/** Counts describe future showings in the requested day, before the card limit. */
export const buildHomepageMovieData = (nearbyCinemas: NearbyCinema[]) => {
  const showingById = new Map(
    nearbyCinemas.flatMap((cinema) =>
      cinema.movies.flatMap((movie) =>
        movie.showings.map((showing) => [showing.id, showing] as const),
      ),
    ),
  );
  const grouped = groupMoviesByTitle(
    nearbyCinemas.map((cinema) => ({
      ...cinema,
      movies: cinema.movies.map((movie) => ({
        ...movie,
        // The REST cards historically expose popularity, not the TMDB payload.
        tmdbMetadata: movie.tmdbMetadata
          ? { popularity: movie.tmdbMetadata.popularity }
          : null,
      })),
    })),
  );
  const publicShowing = (
    showing: NonNullable<(typeof grouped)[number]["nextShowing"]>,
  ) => ({
    ...showingById.get(showing.id),
    ...showing,
  });
  const movies = grouped.slice(0, 18).map((movie) => ({
    movieId: movie.movieId,
    name: movie.name,
    coverUrl: movie.coverUrl,
    tmdbPopularity: movie.tmdbPopularity,
    showingsCount: movie.showingsCount,
    nextShowing: movie.nextShowing
      ? publicShowing(movie.nextShowing)
      : undefined,
    cinemas: movie.cinemas.map((entry) => ({
      cinema: {
        id: entry.cinema.id,
        name: entry.cinema.name,
        slug: entry.cinema.slug,
        distanceKm: entry.cinema.distanceKm,
        city: entry.cinema.city,
      },
      showings: entry.showings.map(publicShowing),
      nextShowing: entry.nextShowing
        ? publicShowing(entry.nextShowing)
        : undefined,
    })),
  }));
  return {
    movies,
    movieCount: grouped.length,
    visibleMovieCount: movies.length,
    totalShowings: grouped.reduce(
      (total, movie) => total + movie.showingsCount,
      0,
    ),
    visibleShowingsCount: movies.reduce(
      (total, movie) => total + movie.showingsCount,
      0,
    ),
  };
};
