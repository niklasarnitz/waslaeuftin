import type {
  ListingCinema,
  ListingCinemaEntry,
  ListingMovieCard,
  ListingShowing,
  TmdbMetadata,
} from "./types";
import { isShowingMatchingFilters } from "../showingTags/categorizeShowingTags";
import { normalizeMovieTitle } from "../titleNormalization/normalizeMovieTitle";

export interface SourceShowing {
  id: number;
  dateTime: Date | string;
  bookingUrl?: string | null;
  rawMovieName?: string;
  showingAdditionalData?: string[] | null;
  /** IANA time zone of the cinema, e.g. "Europe/Berlin". */
  timeZone?: string;
}

export interface SourceMovie {
  movieId?: number;
  name: string;
  coverUrl: string | null;
  tmdbMetadata?: TmdbMetadata | null;
  providerMetadata?: ListingMovieCard["providerMetadata"];
  showings: SourceShowing[];
}

/** Never merge different catalogue IDs, even when their display titles match.
 * ID-less legacy fixtures retain title grouping, separately from known IDs.
 */
export const getMovieGroupingKey = (movie: {
  movieId?: number;
  name: string;
}) =>
  movie.movieId === undefined ? `title:${movie.name}` : `id:${movie.movieId}`;

export const compareMoviesByTitle = (
  left: { movieId?: number; name: string },
  right: { movieId?: number; name: string },
) =>
  left.name.localeCompare(right.name) ||
  (left.movieId !== undefined && right.movieId !== undefined
    ? left.movieId - right.movieId
    : getMovieGroupingKey(left).localeCompare(getMovieGroupingKey(right)));

export type SourceCinema = ListingCinema & {
  movies: SourceMovie[];
};

export function groupMoviesByTitle(
  cinemas: SourceCinema[],
  options?: {
    sortBy?: "popularity" | "name";
    filters?: {
      selectedTags?: string[];
      timeWindow?: "all" | "14" | "18" | "21";
    };
    filterPastShowings?: boolean;
  },
): ListingMovieCard[] {
  const sortBy = options?.sortBy ?? "name";
  const filters = options?.filters;
  const filterPast = options?.filterPastShowings ?? true;
  const nowTime = new Date().getTime();

  const groupedMoviesMap = new Map<
    string,
    {
      movieId?: number;
      name: string;
      coverUrl: string | null;
      tmdbPopularity: number | null;
      tmdbMetadata?: TmdbMetadata | null;
      providerMetadata?: ListingMovieCard["providerMetadata"];
      cinemaEntries: ListingCinemaEntry[];
      showingsCount: number;
      nextShowing?: ListingShowing;
    }
  >();

  // Memoize tags extraction to prevent expensive string/regex operations on the same titles
  const tagsCache = new Map<string, string[]>();

  cinemas.forEach((cinema) => {
    cinema.movies.forEach((movie) => {
      const showingsWithTags: ListingShowing[] = [];

      for (const showing of movie.showings) {
        const d =
          showing.dateTime instanceof Date
            ? showing.dateTime
            : new Date(showing.dateTime);
        if (filterPast && d.getTime() <= nowTime) {
          continue;
        }

        const rawName = showing.rawMovieName ?? movie.name;
        let tags = tagsCache.get(rawName);
        if (!tags) {
          tags = normalizeMovieTitle(rawName).tags;
          tagsCache.set(rawName, tags);
        }

        if (
          filters &&
          !isShowingMatchingFilters(
            d,
            [...tags, ...(showing.showingAdditionalData ?? [])],
            {
              selectedTags: filters.selectedTags ?? [],
              timeWindow: filters.timeWindow ?? "all",
            },
            showing.timeZone,
          )
        )
          continue;

        showingsWithTags.push({
          id: showing.id,
          dateTime: d,
          bookingUrl: showing.bookingUrl,
          rawMovieName: rawName,
          showingAdditionalData: showing.showingAdditionalData,
          tags,
          timeZone: showing.timeZone,
        });
      }

      if (showingsWithTags.length === 0) {
        return;
      }

      showingsWithTags.sort(
        (left, right) =>
          new Date(left.dateTime).getTime() -
            new Date(right.dateTime).getTime() || left.id - right.id,
      );
      const nextShowing = showingsWithTags[0];
      const movieKey = getMovieGroupingKey(movie);
      const existingMovie = groupedMoviesMap.get(movieKey);
      const moviePopularity =
        (movie.tmdbMetadata?.popularity as number | undefined) ?? null;

      if (!existingMovie) {
        groupedMoviesMap.set(movieKey, {
          movieId: movie.movieId,
          name: movie.name,
          coverUrl: movie.coverUrl,
          tmdbPopularity: moviePopularity,
          tmdbMetadata: movie.tmdbMetadata,
          providerMetadata: movie.providerMetadata,
          cinemaEntries: [
            {
              cinema,
              showings: showingsWithTags,
              nextShowing,
            },
          ],
          showingsCount: showingsWithTags.length,
          nextShowing,
        });

        return;
      }

      existingMovie.cinemaEntries.push({
        cinema,
        showings: showingsWithTags,
        nextShowing,
      });
      existingMovie.showingsCount += showingsWithTags.length;

      if (!existingMovie.coverUrl && movie.coverUrl) {
        existingMovie.coverUrl = movie.coverUrl;
      }

      if (!existingMovie.tmdbMetadata && movie.tmdbMetadata) {
        existingMovie.tmdbMetadata = movie.tmdbMetadata;
      }

      if (
        moviePopularity !== null &&
        (existingMovie.tmdbPopularity === null ||
          moviePopularity > existingMovie.tmdbPopularity)
      ) {
        existingMovie.tmdbPopularity = moviePopularity;
      }

      if (nextShowing) {
        const nextTime =
          nextShowing.dateTime instanceof Date
            ? nextShowing.dateTime.getTime()
            : new Date(nextShowing.dateTime).getTime();
        const existingTime = existingMovie.nextShowing
          ? existingMovie.nextShowing.dateTime instanceof Date
            ? existingMovie.nextShowing.dateTime.getTime()
            : new Date(existingMovie.nextShowing.dateTime).getTime()
          : Infinity;

        if (nextTime < existingTime) {
          existingMovie.nextShowing = nextShowing;
        }
      }
    });
  });

  const sorted: ListingMovieCard[] = [];
  for (const movie of groupedMoviesMap.values()) {
    if (movie.nextShowing) {
      const nextDate =
        movie.nextShowing.dateTime instanceof Date
          ? movie.nextShowing.dateTime
          : new Date(movie.nextShowing.dateTime);

      sorted.push({
        ...movie,
        cinemas: movie.cinemaEntries,
        cinemaEntries: movie.cinemaEntries,
        nextShowingDate: nextDate,
      });
    }
  }

  sorted.sort((left, right) => {
    if (sortBy === "popularity") {
      const leftPopularity = left.tmdbPopularity ?? 0;
      const rightPopularity = right.tmdbPopularity ?? 0;

      if (leftPopularity !== rightPopularity) {
        return rightPopularity - leftPopularity;
      }
    }

    return compareMoviesByTitle(left, right);
  });

  return sorted;
}
