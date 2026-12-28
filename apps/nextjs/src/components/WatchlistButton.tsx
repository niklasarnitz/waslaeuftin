"use client";

import { Bookmark } from "lucide-react";

import type { SavedMovie } from "@waslaeuftin/hooks/useWatchlist";
import {
  toggleSavedMovie,
  useIsMovieSaved,
} from "@waslaeuftin/hooks/useWatchlist";

export const WatchlistButton = ({ movie }: { movie: SavedMovie }) => {
  const saved = useIsMovieSaved(movie);
  return (
    <button
      type="button"
      // The label stays the same; `aria-pressed` announces the state.
      aria-label={`${movie.name} merken`}
      aria-pressed={saved}
      title={saved ? "Von der Merkliste entfernen" : "Auf die Merkliste setzen"}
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
