"use client";

import { useState } from "react";

import type { ListingMovieCard } from "@waslaeuftin/core";
import type { ProgrammePreferences } from "@waslaeuftin/helpers/programmePreferences";
import { CinemaShowingsCard } from "@waslaeuftin/components/movie-listing/CinemaShowingsCard";
import { displayMetadata } from "@waslaeuftin/core";
import { movieLabel } from "@waslaeuftin/helpers/seo";
import { useEnglish } from "@waslaeuftin/lib/language";

export function NearbyScreenings({
  film,
  date,
  preferences,
  expanded = false,
  showTitle = false,
}: {
  film: ListingMovieCard;
  date?: string | null;
  preferences?: ProgrammePreferences;
  expanded?: boolean;
  showTitle?: boolean;
}) {
  const english = useEnglish();
  const [opened, setOpened] = useState(false);
  const count = film.cinemas.length;
  return (
    <details
      open={expanded}
      onToggle={(event) => setOpened(event.currentTarget.open)}
      className="border-border/70 col-span-full border-t pt-2"
    >
      <summary className="text-primary cursor-pointer py-1.5 text-xs font-semibold hover:underline">
        {showTitle ? (
          <span className="text-foreground text-sm">{movieLabel(film)} · </span>
        ) : (
          <span className="sr-only">{movieLabel(film)}: </span>
        )}
        {english
          ? count === 1
            ? "1 other cinema nearby"
            : `${count} other cinemas nearby`
          : count === 1
            ? "1 anderes Kino in der Nähe"
            : `${count} andere Kinos in der Nähe`}
      </summary>
      {(expanded || opened) && (
        <div className="bg-muted/50 mt-1 space-y-3 rounded-xl p-3">
          <p className="text-muted-foreground text-xs">
            {film.cinemas.some(({ cinema }) => cinema.distanceKm != null)
              ? english
                ? "Straight-line distance from this cinema · up to 20 km"
                : "Luftlinie ab diesem Kino · bis 20 km"
              : english
                ? "Distance unknown"
                : "Entfernung unbekannt"}
          </p>
          {film.cinemas.map((entry) => (
            <CinemaShowingsCard
              key={entry.cinema.id}
              cinemaEntry={entry}
              movieName={film.name}
              runtime={displayMetadata(film)?.runtime}
              date={date}
              preferences={preferences}
            />
          ))}
        </div>
      )}
    </details>
  );
}
