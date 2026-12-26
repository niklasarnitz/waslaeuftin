import type { Countries, Prisma } from "@waslaeuftin/db";
import { withScheduleTimeZone } from "@waslaeuftin/api/internal/scheduleDay";
import { compareMoviesByTitle } from "@waslaeuftin/core/movieGrouping";

export const publicTmdbMetadataSelect = {
  tmdbId: true,
  title: true,
  originalTitle: true,
  overview: true,
  tagline: true,
  posterPath: true,
  backdropPath: true,
  releaseDate: true,
  runtime: true,
  popularity: true,
  voteAverage: true,
  voteCount: true,
  genres: true,
  certification: true,
  trailerUrl: true,
  directors: true,
  cast: true,
  productionCompanies: true,
  keywordsJson: true,
} as const satisfies Prisma.TmdbMetadataSelect;

// Explicit allowlist: provider payloads, source evidence and matcher decisions
// must never be included in a public programme, including direct tRPC calls.
export const publicShowingSelect = {
  id: true,
  movieId: true,
  cinemaId: true,
  dateTime: true,
  bookingUrl: true,
  rawMovieName: true,
  showingAdditionalData: true,
  isListed: true,
  movie: {
    select: {
      id: true,
      name: true,
      coverUrl: true,
      tmdbMetadata: { select: publicTmdbMetadataSelect },
    },
  },
} as const satisfies Prisma.ShowingSelect;

type PublicShowing = Prisma.ShowingGetPayload<{
  select: typeof publicShowingSelect;
}>;

// Prisma JSON is not an array contract. Expose typed, validated public credits
// instead, so both clients can consume them without widening metadata to any.
const publicCredits = (value: unknown) => {
  if (!Array.isArray(value)) return null;
  return value.flatMap((entry: unknown) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("id" in entry) ||
      typeof entry.id !== "number" ||
      !("name" in entry) ||
      typeof entry.name !== "string"
    )
      return [];
    return [
      {
        id: entry.id,
        name: entry.name,
        ...("profilePath" in entry && typeof entry.profilePath === "string"
          ? { profilePath: entry.profilePath }
          : {}),
        ...("character" in entry && typeof entry.character === "string"
          ? { character: entry.character }
          : {}),
        ...("logoPath" in entry && typeof entry.logoPath === "string"
          ? { logoPath: entry.logoPath }
          : {}),
        ...("originCountry" in entry && typeof entry.originCountry === "string"
          ? { originCountry: entry.originCountry }
          : {}),
      },
    ];
  });
};

const publicMetadata = (metadata: PublicShowing["movie"]["tmdbMetadata"]) =>
  metadata && {
    ...metadata,
    directors: publicCredits(metadata.directors),
    cast: publicCredits(metadata.cast),
    productionCompanies: publicCredits(metadata.productionCompanies),
  };

/** The same public per-cinema movie shape for cities, nearby, favourites and slugs. */
export const groupCinemaShowings = <
  C extends { country: Countries; showings: PublicShowing[] },
>(
  rawCinema: C,
) => {
  const { showings, ...cinema } = rawCinema;
  type Movie = Omit<PublicShowing["movie"], "id" | "tmdbMetadata"> & {
    tmdbMetadata: ReturnType<typeof publicMetadata>;
    movieId: number;
    showings: (Omit<PublicShowing, "movie"> & { timeZone: string })[];
  };
  const movies = new Map<number, Movie>();
  for (const showing of withScheduleTimeZone(showings, rawCinema.country)) {
    const { movie, ...slot } = showing;
    const existing = movies.get(movie.id);
    if (existing) {
      existing.showings.push(slot);
    } else {
      const { id, ...details } = movie;
      movies.set(id, {
        ...details,
        tmdbMetadata: publicMetadata(movie.tmdbMetadata),
        movieId: id,
        showings: [slot],
      });
    }
  }
  const sortedMovies = Array.from(movies.values()).sort(compareMoviesByTitle);
  for (const movie of sortedMovies) {
    movie.showings.sort(
      (left, right) =>
        left.dateTime.getTime() - right.dateTime.getTime() ||
        left.id - right.id,
    );
  }
  return {
    ...cinema,
    movies: sortedMovies,
  };
};
