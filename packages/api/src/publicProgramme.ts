import type { ProviderMetadata } from "@waslaeuftin/core";
import type { Countries, Prisma, db as prismaDb } from "@waslaeuftin/db";
import { withScheduleTimeZone } from "@waslaeuftin/api/internal/scheduleDay";
import { classifySneakTitle } from "@waslaeuftin/core";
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

const plainText = (value: unknown, limit: number) =>
  typeof value === "string"
    ? value
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, limit) || undefined
    : undefined;

export function programmeTitle(
  country: Countries,
  raw: string,
  canonical: string,
) {
  return usesLocalTitle(country)
    ? (plainText(raw, 500) ?? canonical)
    : canonical;
}

export const localTitleCountries: Countries[] = [
  "UNITED_KINGDOM",
  "ITALY",
  "DENMARK",
  "IRELAND",
];
const usesLocalTitle = (country: Countries) =>
  localTitleCountries.includes(country);

const mediaUrl = (value: unknown) => {
  if (typeof value !== "string" || value.length > 2048 || !URL.canParse(value))
    return;
  const url = new URL(value);
  if (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    url.hostname.includes(".") &&
    !/^[\d.]+$/.test(url.hostname)
  )
    return url.href;
};

// Read one slot per film and venue. Certificates and translations can differ
// even when two markets share one canonical movie ID.
export const providerFilmDetails = async (
  db: typeof prismaDb,
  ids: number[],
) => {
  const rows = ids.length
    ? await db.$queryRaw<
        {
          id: number;
          rawMovieName: string;
          fallback: Record<string, unknown> | null;
          runtime: unknown;
        }[]
      >`
    SELECT id, "rawMovieName", "sourceMetadata" #> '{movie,fallback}' AS fallback,
           "sourceEvidence" -> 'runtimeMinutes' AS runtime
    FROM "Showing" WHERE id = ANY(${ids}::int[]) AND "isListed"
  `
    : [];
  return new Map(
    rows
      .filter((row) => !classifySneakTitle(row.rawMovieName).isUnannounced)
      .map(({ id, fallback, runtime }) => [
        id,
        {
          overview: plainText(fallback?.overview, 3000),
          genres: plainText(fallback?.genres, 160),
          certification: plainText(fallback?.certification, 48),
          trailerUrl: mediaUrl(fallback?.trailerUrl),
          posterUrl: mediaUrl(fallback?.posterUrl),
          runtime:
            typeof runtime === "number" &&
            Number.isSafeInteger(runtime) &&
            runtime > 0
              ? runtime
              : undefined,
        },
      ]),
  );
};

export const groupProgramme = async <
  C extends { country: Countries; showings: PublicShowing[] },
>(
  db: typeof prismaDb,
  cinemas: C[],
) => {
  const grouped = cinemas.map(groupCinemaShowings);
  const localListings = grouped.flatMap((cinema) =>
    cinema.movies.filter(
      (movie) => !movie.tmdbMetadata || usesLocalTitle(cinema.country),
    ),
  );
  const details = await providerFilmDetails(
    db,
    localListings.flatMap((movie) =>
      movie.showings.slice(0, 1).map((slot) => slot.id),
    ),
  );
  for (const movie of localListings) {
    const first = movie.showings[0];
    if (!first) continue;
    const fallback = details.get(first.id);
    if (movie.tmdbMetadata) {
      // Keep identity and credits, but use local copy and certification.
      movie.tmdbMetadata = {
        ...movie.tmdbMetadata,
        title: movie.name,
        overview: fallback?.overview ?? null,
        genres: fallback?.genres ?? null,
        certification: fallback?.certification ?? null,
        tagline: null,
        trailerUrl: fallback?.trailerUrl ?? null,
        releaseDate: null,
      };
    }
    if (!fallback) continue;
    movie.providerMetadata = fallback;
    movie.coverUrl ??= fallback.posterUrl ?? null;
  }
  return grouped;
};

/** The same public per-cinema movie shape for cities, nearby, favourites and slugs. */
const groupCinemaShowings = <
  C extends { country: Countries; showings: PublicShowing[] },
>(
  rawCinema: C,
) => {
  const { showings, ...cinema } = rawCinema;
  type Movie = Omit<PublicShowing["movie"], "id" | "tmdbMetadata"> & {
    tmdbMetadata: ReturnType<typeof publicMetadata>;
    providerMetadata?: ProviderMetadata;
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
        name: programmeTitle(cinema.country, slot.rawMovieName, details.name),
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
