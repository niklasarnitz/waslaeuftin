"use client";

import Link from "next/link";

import type { ListingMovieCard } from "@waslaeuftin/core";
import type { ProgrammePreferences } from "@waslaeuftin/helpers/programmePreferences";
import { PinnedCinemaStar } from "@waslaeuftin/components/movie-listing/CinemaShowingsCard";
import { NearbyScreenings } from "@waslaeuftin/components/movie-listing/NearbyScreenings";
import { ShowingTimePill } from "@waslaeuftin/components/movie-listing/ShowingTimePill";
import { WatchlistButton } from "@waslaeuftin/components/WatchlistButton";
import {
  displayMetadata,
  formatDistance,
  getHoursInTimeZone,
} from "@waslaeuftin/core";
import {
  listingPath,
  movieLabel,
  movieWeekPath,
} from "@waslaeuftin/helpers/seo";
import { useEnglish } from "@waslaeuftin/lib/language";

/** One day's screenings by start time, grouped by the cinema's local hour. */
export const ScreeningTimeline = ({
  alternatives,
  cities,
  movies,
  date,
  preferences,
}: {
  alternatives?: Map<number, ListingMovieCard>;
  cities?: string[];
  movies: ListingMovieCard[];
  date?: string | null;
  preferences?: ProgrammePreferences;
}) => {
  const english = useEnglish();
  const screenings = movies
    .flatMap((movie) =>
      movie.cinemas.flatMap(({ cinema, showings }) =>
        showings.map((showing) => ({
          movie,
          cinema,
          showing,
          start: new Date(showing.dateTime).getTime(),
        })),
      ),
    )
    .sort(
      (left, right) =>
        left.start - right.start ||
        left.movie.name.localeCompare(right.movie.name, "de") ||
        left.cinema.name.localeCompare(right.cinema.name, "de") ||
        left.showing.id - right.showing.id,
    );
  const hours = new Map<number, typeof screenings>();
  for (const screening of screenings) {
    const { dateTime, timeZone } = screening.showing;
    const hour = getHoursInTimeZone(dateTime, timeZone);
    const group = hours.get(hour);
    if (group) group.push(screening);
    else hours.set(hour, [screening]);
  }

  return (
    <div className="space-y-4">
      {[...hours].map(([hour, group]) => (
        <section key={hour} aria-labelledby={`programm-${hour}-uhr`}>
          <h3
            id={`programm-${hour}-uhr`}
            className="mb-1.5 text-base font-bold tracking-tight"
          >
            {english ? `${String(hour).padStart(2, "0")}:00` : `${hour} Uhr`}
          </h3>
          <ul className="border-border/70 bg-background/85 divide-border/70 divide-y rounded-xl border">
            {group.map(({ movie, cinema, showing }) => {
              const alternative = movie.movieId
                ? alternatives?.get(movie.movieId)
                : undefined;
              const metadata = displayMetadata(movie);
              const meta = [
                metadata?.runtime &&
                  `${metadata.runtime} ${english ? "min" : "Min."}`,
                metadata?.certification &&
                  `${english ? "Age rating" : "Freigabe"}: ${metadata.certification}`,
              ].filter(Boolean);
              return (
                <li
                  key={showing.id}
                  className="grid gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[13rem_minmax(0,1fr)_minmax(0,16rem)] sm:items-center"
                >
                  <div className="min-w-0">
                    <ShowingTimePill
                      runtime={metadata?.runtime}
                      showing={showing}
                      movieName={movie.name}
                      cinemaName={cinema.name}
                      preferences={preferences}
                    />
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="min-w-0 flex-1 text-sm font-semibold wrap-anywhere">
                      {movie.movieId ? (
                        <Link
                          prefetch={false}
                          href={movieWeekPath(
                            movie.movieId,
                            cities ?? (cinema.city ? [cinema.city.slug] : []),
                            date,
                          )}
                          className="hover:underline"
                        >
                          {movieLabel(movie)}{" "}
                          <span className="text-primary text-xs">
                            · {english ? "7 days" : "7 Tage"}
                          </span>
                        </Link>
                      ) : (
                        movieLabel(movie)
                      )}
                      {meta.length > 0 && (
                        <span className="text-muted-foreground ml-2 text-xs font-normal whitespace-nowrap">
                          {meta.join(" · ")}
                        </span>
                      )}
                    </p>
                    {movie.movieId && (
                      <WatchlistButton
                        movie={{
                          movieId: movie.movieId,
                          name: movieLabel(movie),
                          tmdbId: movie.tmdbMetadata?.tmdbId,
                          coverUrl: movie.coverUrl,
                        }}
                      />
                    )}
                  </div>
                  <p className="text-muted-foreground min-w-0 text-xs wrap-anywhere">
                    {preferences?.pinnedIds.includes(cinema.id) && (
                      <>
                        <PinnedCinemaStar />{" "}
                      </>
                    )}
                    <Link
                      href={listingPath("cinema", cinema.slug, date, cinema.id)}
                      className="font-medium hover:underline"
                    >
                      {cinema.name}
                    </Link>
                    {cinema.city && ` · ${cinema.city.name}`}
                    {cinema.distanceKm != null &&
                      ` · ${formatDistance(cinema.distanceKm)}`}
                  </p>
                  {alternative && (
                    <NearbyScreenings
                      film={alternative}
                      date={date}
                      preferences={preferences}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
};
