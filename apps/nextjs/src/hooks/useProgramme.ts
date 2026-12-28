"use client";

import { useMemo } from "react";

import type { SourceCinema } from "@waslaeuftin/core";
import type { CinemaChoice } from "@waslaeuftin/hooks/useCinemaPreferences";
import { groupMoviesByTitle, useShowingFilters } from "@waslaeuftin/core";
import { PREFERENCE_VALUE_KEYS } from "@waslaeuftin/helpers/preferenceStorageKeys";
import { rankProgramme } from "@waslaeuftin/helpers/programmePreferences";
import { useCinemaPreferences } from "@waslaeuftin/hooks/useCinemaPreferences";
import { useCinemaSelection } from "@waslaeuftin/hooks/useCinemaSelection";
import { useStoredPreference } from "@waslaeuftin/hooks/useStoredPreference";

const SORT_OPTIONS = ["popularity", "name"] as const;
const VIEW_OPTIONS = ["films", "times"] as const;

/** Filters, sorting and view of one listing. Neither the date nor the area is
 * stored here, so switching the view cannot change them. A page about one
 * cinema turns `applyExclusions` off, so that it keeps showing its programme.
 */
export function useProgramme<T extends SourceCinema>(
  cinemas: T[],
  { applyExclusions = true }: { applyExclusions?: boolean } = {},
) {
  const { filters, toggleTag, selectTime, resetFilters } = useShowingFilters();
  const [sortBy, setSortBy] = useStoredPreference(
    PREFERENCE_VALUE_KEYS.sort,
    SORT_OPTIONS,
  );
  const [view, setView] = useStoredPreference(
    PREFERENCE_VALUE_KEYS.view,
    VIEW_OPTIONS,
  );
  const {
    preferences,
    pins,
    exclusions,
    setLanguage,
    setFormat,
    togglePin,
    toggleExclusion,
  } = useCinemaPreferences();
  const visibleCinemas = useMemo(() => {
    if (!applyExclusions || !exclusions.length) return cinemas;
    const excludedIds = new Set(exclusions.map((cinema) => cinema.id));
    return cinemas.filter((cinema) => !excludedIds.has(cinema.id));
  }, [applyExclusions, cinemas, exclusions]);
  const { selectedIds, filteredCinemas, toggleCinema, clearSelection } =
    useCinemaSelection(visibleCinemas);

  const grouped = useMemo(
    () => groupMoviesByTitle(filteredCinemas, { sortBy, filters }),
    [filteredCinemas, sortBy, filters],
  );
  const movies = useMemo(
    () =>
      preferences.language === "any" &&
      preferences.format === "any" &&
      !preferences.pinnedIds.length
        ? grouped
        : rankProgramme(grouped, preferences),
    [grouped, preferences],
  );
  const showingsCount = movies.reduce(
    (total, movie) => total + movie.showingsCount,
    0,
  );

  return {
    /** The whole listing, including excluded cinemas. */
    cinemas,
    visibleCinemas,
    pins,
    togglePin,
    exclusions,
    toggleExclusion: (cinema: CinemaChoice) => {
      // Otherwise restoring the cinema would bring back its old filter.
      if (selectedIds.includes(cinema.id)) toggleCinema(cinema.id);
      toggleExclusion(cinema);
    },
    preferences,
    setLanguage,
    setFormat,
    filteredCinemas,
    movies,
    showingsCount,
    filters,
    toggleTag,
    selectTime,
    sortBy,
    setSortBy,
    view,
    setView,
    selectedIds,
    toggleCinema,
    clearSelection,
    hasFilters:
      selectedIds.length > 0 ||
      filters.selectedTags.length > 0 ||
      filters.timeWindow !== "all",
    reset: () => {
      clearSelection();
      resetFilters();
    },
  };
}

export type Programme = ReturnType<typeof useProgramme>;
