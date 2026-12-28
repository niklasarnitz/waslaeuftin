"use client";

import Link from "next/link";
import { MapPin, Star } from "lucide-react";

import type { ListingCinemaEntry } from "@waslaeuftin/core";
import type { ProgrammePreferences } from "@waslaeuftin/helpers/programmePreferences";
import { ShowingTimePill } from "@waslaeuftin/components/movie-listing/ShowingTimePill";
import { formatDistance } from "@waslaeuftin/core";
import { listingPath } from "@waslaeuftin/helpers/seo";
import { useEnglish } from "@waslaeuftin/lib/language";

type CinemaShowingsCardProps = {
  cinemaEntry: ListingCinemaEntry;
  movieName: string;
  date?: string | null;
  preferences?: ProgrammePreferences;
  runtime?: number | null;
};

export const PinnedCinemaStar = () => {
  const english = useEnglish();
  return (
    <span
      title={english ? "Preferred cinema" : "Bevorzugtes Kino"}
      className="inline-flex align-[-0.125em]"
    >
      <Star
        aria-hidden="true"
        className="fill-primary text-primary h-3 w-3 sm:h-3.5 sm:w-3.5"
      />
      <span className="sr-only">
        {english ? "Preferred cinema: " : "Bevorzugtes Kino: "}
      </span>
    </span>
  );
};

export const CinemaShowingsCard = ({
  cinemaEntry,
  movieName,
  date,
  preferences,
  runtime,
}: CinemaShowingsCardProps) => {
  return (
    <div className="min-w-0">
      <div className="text-muted-foreground mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs sm:text-sm">
        {preferences?.pinnedIds.includes(cinemaEntry.cinema.id) ? (
          <PinnedCinemaStar />
        ) : (
          <MapPin className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
        )}
        <Link
          href={listingPath(
            "cinema",
            cinemaEntry.cinema.slug,
            date,
            cinemaEntry.cinema.id,
          )}
          className="font-medium hover:underline"
        >
          {cinemaEntry.cinema.name}
        </Link>
        {cinemaEntry.cinema.city && (
          <>
            <span className="text-foreground/40">•</span>
            <Link
              href={listingPath("city", cinemaEntry.cinema.city.slug, date)}
              className="hover:underline"
            >
              {cinemaEntry.cinema.city.name}
            </Link>
          </>
        )}
        {cinemaEntry.cinema.distanceKm != null && (
          <>
            <span className="text-foreground/40">•</span>
            <span>{formatDistance(cinemaEntry.cinema.distanceKm)}</span>
          </>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5 sm:gap-2">
        {cinemaEntry.showings.map((showing) => (
          <ShowingTimePill
            key={showing.id}
            showing={showing}
            movieName={movieName}
            cinemaName={cinemaEntry.cinema.name}
            preferences={preferences}
            runtime={runtime}
          />
        ))}
      </div>
    </div>
  );
};
