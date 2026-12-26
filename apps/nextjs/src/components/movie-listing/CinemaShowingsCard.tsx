import Link from "next/link";
import { MapPin } from "lucide-react";

import type { ListingCinemaEntry } from "@waslaeuftin/core";
import { ShowingTimePill } from "@waslaeuftin/components/movie-listing/ShowingTimePill";
import { formatDistance } from "@waslaeuftin/core";
import { listingPath } from "@waslaeuftin/helpers/seo";

type CinemaShowingsCardProps = {
  cinemaEntry: ListingCinemaEntry;
  movieName: string;
  date?: string | null;
};

export const CinemaShowingsCard = ({
  cinemaEntry,
  movieName,
  date,
}: CinemaShowingsCardProps) => {
  return (
    <div className="border-border/70 bg-background/70 rounded-lg border p-2.5 sm:rounded-xl sm:p-3">
      <div className="text-muted-foreground mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs sm:text-sm">
        <MapPin className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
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
          />
        ))}
      </div>
    </div>
  );
};
