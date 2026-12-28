"use client";

import { Bookmark } from "lucide-react";

import type { SavedMovie } from "@waslaeuftin/hooks/useWatchlist";
import {
  toggleSavedMovie,
  useIsMovieSaved,
} from "@waslaeuftin/hooks/useWatchlist";
import { useEnglish } from "@waslaeuftin/lib/language";

export const WatchlistButton = ({ movie }: { movie: SavedMovie }) => {
  const english = useEnglish();
  const saved = useIsMovieSaved(movie);
  return (
    <button
      type="button"
      // The label stays the same; `aria-pressed` announces the state.
      aria-label={english ? `Save ${movie.name}` : `${movie.name} merken`}
      aria-pressed={saved}
      title={
        saved
          ? english
            ? "Remove from watchlist"
            : "Von der Merkliste entfernen"
          : english
            ? "Add to watchlist"
            : "Auf die Merkliste setzen"
      }
      onClick={() => toggleSavedMovie(movie)}
      className={`focus-visible:ring-ring inline-flex size-9 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:outline-none ${saved ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted"}`}
    >
      <Bookmark
        aria-hidden="true"
        className={`size-4 ${saved ? "fill-current" : ""}`}
      />
    </button>
  );
};
