export interface ListingCity {
  slug: string;
  name: string;
}

export interface ListingCinema {
  id: number;
  slug: string;
  name: string;
  city?: ListingCity;
  distanceKm?: number | null;
  href?: string;
}

export interface ListingShowing {
  id: number;
  dateTime: Date | string;
  bookingUrl?: string | null;
  rawMovieName?: string;
  showingAdditionalData?: string[] | null;
  tags?: string[];
  /** IANA time zone of the cinema, e.g. "Europe/Berlin". */
  timeZone?: string;
}

/** These destinations show the programme rather than a session checkout. */
export function isCinemaListingUrl(bookingUrl: ListingShowing["bookingUrl"]) {
  const url = bookingUrl?.trim();
  return (
    !!url &&
    (url.startsWith("https://www.picturehouses.com/cinema/") ||
      /^https:\/\/(?:www\.)?odeoncinemas\.ie\/cinemas\/[\w-]+\/$/.test(url) ||
      url === "https://www.cineworld.ie/")
  );
}

export interface ListingCinemaEntry {
  cinema: ListingCinema;
  showings: ListingShowing[];
  nextShowing?: ListingShowing;
}

export interface ProviderMetadata {
  overview?: string;
  genres?: string;
  certification?: string;
  trailerUrl?: string;
  posterUrl?: string;
  runtime?: number;
}

export interface ListingMovieCard {
  /** Stable catalogue identity; absent only for legacy client data. */
  movieId?: number;
  name: string;
  coverUrl: string | null;
  tmdbPopularity?: number | null;
  tmdbMetadata?: TmdbMetadata | null;
  providerMetadata?: ProviderMetadata;
  cinemaEntries?: ListingCinemaEntry[];
  cinemas: ListingCinemaEntry[];
  showingsCount: number;
  nextShowing?: ListingShowing;
  nextShowingDate?: Date;
}

export function displayMetadata(movie: ListingMovieCard): TmdbMetadata | null {
  if (movie.tmdbMetadata) return movie.tmdbMetadata;
  return movie.providerMetadata ? { ...movie.providerMetadata } : null;
}

export function certificationLabel(movie: ListingMovieCard) {
  const rating = displayMetadata(movie)?.certification;
  // Local programme data can override the TMDB certificate, even on matched films.
  if (!rating || movie.providerMetadata?.certification) return rating;
  return /^(0|6|12|16|18)$/.test(rating) ? `FSK ${rating}` : rating;
}

export interface CinemaFilterOption {
  id: number;
  slug: string;
  name: string;
}

export interface TmdbMetadata {
  tmdbId?: number | null;
  title?: string | null;
  originalTitle?: string | null;
  originalLanguage?: string | null;
  overview?: string | null;
  tagline?: string | null;
  posterPath?: string | null;
  backdropPath?: string | null;
  releaseDate?: string | null;
  runtime?: number | null;
  popularity?: number | null;
  voteAverage?: number | null;
  voteCount?: number | null;
  status?: string | null;
  homepage?: string | null;
  imdbId?: string | null;
  genres?: string | null;
  certification?: string | null;
  trailerUrl?: string | null;
  directors?:
    { id: number; name: string; profilePath?: string | null }[] | null;
  cast?:
    | {
        id: number;
        name: string;
        character?: string | null;
        profilePath?: string | null;
      }[]
    | null;
  crew?:
    | {
        id: number;
        name: string;
        job: string;
        department: string;
        profilePath?: string | null;
      }[]
    | null;
  productionCompanies?:
    | {
        id: number;
        name: string;
        logoPath?: string | null;
        originCountry?: string;
      }[]
    | null;
  keywordsJson?: unknown;
  [key: string]: unknown;
}
