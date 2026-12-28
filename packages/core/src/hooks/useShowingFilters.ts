"use client";

import { useCallback, useState } from "react";

import type { ShowingFilterOptions } from "../showingTags/categorizeShowingTags";

export const TAG_OPTIONS = [
  { id: "OV", label: "OV" },
  { id: "OmU", label: "OmU" },
  { id: "Untertitel", label: "Untertitel" },
  { id: "Englisch", label: "Englisch" },
  { id: "3D", label: "3D" },
  { id: "IMAX", label: "IMAX" },
  { id: "70mm/35mm", label: "70mm / 35mm" },
  { id: "Atmos", label: "Atmos" },
  { id: "Audiodeskription", label: "Audiodeskription" },
  { id: "Rollstuhl", label: "Rollstuhlplätze" },
  { id: "Recliner", label: "Recliner" },
] as const;

const englishTags: Partial<Record<(typeof TAG_OPTIONS)[number]["id"], string>> =
  {
    OV: "Original version",
    OmU: "Subtitled original",
    Untertitel: "Subtitles",
    Englisch: "English",
    Audiodeskription: "Audio description",
    Rollstuhl: "Wheelchair spaces",
  };

export function filterTagLabel(
  option: (typeof TAG_OPTIONS)[number],
  english: boolean,
) {
  return english ? (englishTags[option.id] ?? option.label) : option.label;
}

export const TIME_OPTIONS: {
  id: ShowingFilterOptions["timeWindow"];
  label: string;
}[] = [
  { id: "all", label: "Alle Zeiten" },
  { id: "14", label: "Ab 14:00" },
  { id: "18", label: "Ab 18:00" },
  { id: "21", label: "Ab 21:00" },
] as const;

export function useShowingFilters(
  initialFilters: ShowingFilterOptions = {
    selectedTags: [],
    timeWindow: "all",
  },
) {
  const [filters, setFilters] = useState<ShowingFilterOptions>(initialFilters);

  const toggleTag = useCallback((tagId: string) => {
    setFilters((prev) => {
      const exists = prev.selectedTags.includes(tagId);
      const newTags = exists
        ? prev.selectedTags.filter((t) => t !== tagId)
        : [...prev.selectedTags, tagId];
      return { ...prev, selectedTags: newTags };
    });
  }, []);

  const selectTime = useCallback(
    (timeId: ShowingFilterOptions["timeWindow"]) => {
      setFilters((prev) => ({ ...prev, timeWindow: timeId }));
    },
    [],
  );

  const resetFilters = useCallback(() => {
    setFilters({ selectedTags: [], timeWindow: "all" });
  }, []);

  return {
    filters,
    toggleTag,
    selectTime,
    resetFilters,
  };
}
