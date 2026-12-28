"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ChevronDown, Film, Play, Star } from "lucide-react";

import type { ListingMovieCard } from "@waslaeuftin/core";
import type { ProgrammePreferences } from "@waslaeuftin/helpers/programmePreferences";
import { CinemaShowingsCard } from "@waslaeuftin/components/movie-listing/CinemaShowingsCard";
import { NearbyScreenings } from "@waslaeuftin/components/movie-listing/NearbyScreenings";
import { MovieCover } from "@waslaeuftin/components/MovieCover";
import { WatchlistButton } from "@waslaeuftin/components/WatchlistButton";
import { displayMetadata, formatShowingTime } from "@waslaeuftin/core";
import { cinemaPreferenceScore } from "@waslaeuftin/helpers/programmePreferences";
import { movieLabel, movieWeekPath } from "@waslaeuftin/helpers/seo";
import { useEnglish } from "@waslaeuftin/lib/language";

type MovieCardProps = {
  alternative?: ListingMovieCard;
  cities?: string[];
  movie: ListingMovieCard;
  date?: string | null;
  eagerCover?: boolean;
  preferences?: ProgrammePreferences;
};

export const MovieCard = ({
  alternative,
  cities,
  movie,
  date,
  eagerCover = false,
  preferences,
}: MovieCardProps) => {
  const english = useEnglish();
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);
  const cinemaEntries = movie.cinemaEntries ?? movie.cinemas;
  const timeZone = cinemaEntries[0]?.showings[0]?.timeZone;
  const localRating =
    timeZone === "Europe/London" || timeZone === "Europe/Dublin";
  // A collapsed card shows only the first cinema: the best match for the
  // preferences, then the nearest, or without a location the one that plays
  // the film next.
  const sortedCinemas = [...cinemaEntries].sort((left, right) => {
    const preference =
      cinemaPreferenceScore(right, preferences) -
      cinemaPreferenceScore(left, preferences);
    if (preference) return preference;

    const distance =
      (left.cinema.distanceKm ?? 0) - (right.cinema.distanceKm ?? 0);
    if (distance) return distance;

    const leftTime = left.nextShowing
      ? new Date(left.nextShowing.dateTime).getTime()
      : Number.POSITIVE_INFINITY;
    const rightTime = right.nextShowing
      ? new Date(right.nextShowing.dateTime).getTime()
      : Number.POSITIVE_INFINITY;

    if (leftTime === rightTime) {
      return left.cinema.name.localeCompare(right.cinema.name);
    }

    return leftTime - rightTime;
  });
  const [firstCinema, ...otherCinemas] = sortedCinemas;

  const meta = displayMetadata(movie);
  const tmdbId = meta?.tmdbId;
  const tmdbMovieUrl = tmdbId
    ? `https://www.themoviedb.org/movie/${tmdbId}`
    : null;

  const directors: Array<{ id: number; name: string }> = Array.isArray(
    meta?.directors,
  )
    ? meta.directors
    : [];

  const cast: Array<{ id: number; name: string; character?: string | null }> =
    Array.isArray(meta?.cast) ? meta.cast.slice(0, 5) : [];

  const productionCompanies: Array<{ id: number; name: string }> =
    Array.isArray(meta?.productionCompanies) ? meta.productionCompanies : [];

  const hasDetails = Boolean(
    meta?.overview ||
    directors.length ||
    cast.length ||
    productionCompanies.length ||
    meta?.trailerUrl ||
    tmdbMovieUrl,
  );
  const expandLabel = otherCinemas.length
    ? english
      ? `${otherCinemas.length} ${otherCinemas.length === 1 ? "more cinema" : "more cinemas"}${hasDetails ? " and details" : ""}`
      : `${otherCinemas.length} ${otherCinemas.length === 1 ? "weiteres Kino" : "weitere Kinos"}${hasDetails ? " und Details" : ""}`
    : "Details";

  return (
    <article className="border-border/70 bg-background/85 rounded-xl border p-3 sm:rounded-2xl sm:p-4">
      <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-x-3 gap-y-2.5 sm:grid-cols-[88px_minmax(0,1fr)] sm:gap-x-4">
        <MovieCover
          title={movie.name}
          coverUrl={movie.coverUrl}
          external={
            !!movie.providerMetadata?.posterUrl &&
            movie.providerMetadata.posterUrl === movie.coverUrl
          }
          className="w-full self-start sm:row-span-2"
          eager={eagerCover}
        />

        <div className="min-w-0 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <h3 className="line-clamp-2 min-w-0 text-base font-bold tracking-tight sm:text-lg">
              {movieLabel(movie)}
            </h3>
            {movie.movieId && (
              <WatchlistButton
                movie={{
                  movieId: movie.movieId,
                  name: movieLabel(movie),
                  tmdbId,
                  coverUrl: movie.coverUrl,
                }}
              />
            )}
          </div>
          <p className="text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            {meta?.certification && (
              <span>
                {movie.tmdbMetadata && !localRating
                  ? `FSK ${meta.certification}`
                  : meta.certification}
              </span>
            )}
            {meta?.runtime ? (
              <span>
                {meta.runtime} {english ? "min" : "Min."}
              </span>
            ) : null}
            {meta?.voteAverage ? (
              <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-400">
                <Star
                  aria-hidden="true"
                  className="h-3 w-3 fill-amber-400 text-amber-400"
                />
                <span className="sr-only">
                  {english ? "Rating" : "Bewertung"}
                </span>
                {meta.voteAverage.toFixed(1)}
              </span>
            ) : null}
            <span>
              {movie.showingsCount}{" "}
              {english
                ? movie.showingsCount === 1
                  ? "showing"
                  : "showings"
                : movie.showingsCount === 1
                  ? "Vorstellung"
                  : "Vorstellungen"}{" "}
              in {cinemaEntries.length}{" "}
              {english
                ? cinemaEntries.length === 1
                  ? "cinema"
                  : "cinemas"
                : cinemaEntries.length === 1
                  ? "Kino"
                  : "Kinos"}
            </span>
            {movie.nextShowing && (
              <span>
                {english ? "Next at" : "Nächste um"}{" "}
                {formatShowingTime(
                  movie.nextShowing.dateTime,
                  movie.nextShowing.timeZone,
                  english,
                )}
              </span>
            )}
            {movie.movieId && (
              <Link
                prefetch={false}
                className="text-primary font-semibold hover:underline"
                href={movieWeekPath(
                  movie.movieId,
                  cities ??
                    cinemaEntries.flatMap(({ cinema }) =>
                      cinema.city ? [cinema.city.slug] : [],
                    ),
                  date,
                )}
              >
                {english ? "Compare 7 days" : "7 Tage vergleichen"}
                <span className="sr-only">: {movie.name}</span>
              </Link>
            )}
          </p>
        </div>

        <div className="col-span-2 min-w-0 space-y-2 sm:col-span-1 sm:col-start-2">
          {firstCinema && (
            <CinemaShowingsCard
              runtime={meta?.runtime}
              cinemaEntry={firstCinema}
              movieName={movie.name}
              date={date}
              preferences={preferences}
            />
          )}
          {alternative && (
            <NearbyScreenings
              film={alternative}
              date={date}
              preferences={preferences}
            />
          )}
          {(otherCinemas.length > 0 || hasDetails) && (
            <>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={detailsId}
                onClick={() => setExpanded((value) => !value)}
                className="text-primary focus-visible:ring-ring mb-0 flex min-h-9 items-center gap-1.5 rounded-md text-xs font-semibold hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                {expanded
                  ? english
                    ? "Show less"
                    : "Weniger anzeigen"
                  : expandLabel}
                <span className="sr-only">
                  {" "}
                  {english ? "for" : "zu"} {movie.name}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
                />
              </button>
              <div id={detailsId} hidden={!expanded} className="space-y-3 pt-2">
                {otherCinemas.map((cinemaEntry) => (
                  <CinemaShowingsCard
                    runtime={meta?.runtime}
                    key={cinemaEntry.cinema.id}
                    cinemaEntry={cinemaEntry}
                    movieName={movie.name}
                    date={date}
                    preferences={preferences}
                  />
                ))}
                {/* Directors, Cast, Studios */}
                {(directors.length > 0 ||
                  cast.length > 0 ||
                  productionCompanies.length > 0) && (
                  <div className="space-y-1.5 text-xs">
                    {directors.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-muted-foreground font-semibold">
                          {english ? "Director:" : "Regie:"}
                        </span>
                        {directors.map((director) => (
                          <a
                            key={`dir-${director.id}`}
                            href={`https://www.themoviedb.org/person/${director.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-muted/70 hover:bg-muted text-foreground border-border/60 hover:border-primary/50 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors"
                          >
                            {director.name}
                          </a>
                        ))}
                      </div>
                    )}

                    {cast.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-muted-foreground font-semibold">
                          {english ? "Cast:" : "Besetzung:"}
                        </span>
                        {cast.map((actor) => (
                          <a
                            key={`actor-${actor.id}`}
                            href={`https://www.themoviedb.org/person/${actor.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-muted/70 hover:bg-muted text-foreground border-border/60 hover:border-primary/50 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors"
                          >
                            {actor.name}
                            {actor.character ? ` (${actor.character})` : ""}
                          </a>
                        ))}
                      </div>
                    )}

                    {productionCompanies.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-muted-foreground font-semibold">
                          Studio:
                        </span>
                        {productionCompanies.map((studio) => (
                          <a
                            key={`studio-${studio.id}`}
                            href={`https://www.themoviedb.org/company/${studio.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-muted/70 hover:bg-muted text-foreground border-border/60 hover:border-primary/50 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors"
                          >
                            {studio.name}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {meta?.overview && (
                  <p className="text-muted-foreground max-w-prose text-sm leading-relaxed">
                    {meta.overview}
                  </p>
                )}
                <div className="flex gap-2">
                  {meta?.trailerUrl && (
                    <a
                      href={meta.trailerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="bg-primary hover:bg-primary/90 text-primary-foreground flex min-h-9 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold shadow-sm transition-colors"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      <span>Trailer</span>
                    </a>
                  )}
                  {tmdbMovieUrl && (
                    <a
                      href={tmdbMovieUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="bg-secondary/80 hover:bg-secondary text-secondary-foreground border-border flex min-h-9 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors"
                    >
                      <Film className="h-3 w-3" />
                      <span>TMDB</span>
                    </a>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </article>
  );
};
