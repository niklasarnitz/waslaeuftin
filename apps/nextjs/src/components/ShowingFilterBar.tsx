"use client";

import React from "react";
import { ArrowUpDown, Clock, Filter } from "lucide-react";

import type { ShowingFilterOptions as WebShowingFilterOptions } from "@waslaeuftin/core";
import type { SortByOption } from "@waslaeuftin/hooks/useSortPreference";
import { TAG_OPTIONS, TIME_OPTIONS } from "@waslaeuftin/core";

export type { WebShowingFilterOptions };

interface ShowingFilterBarProps {
  filters: WebShowingFilterOptions;
  onChangeFilters: (filters: WebShowingFilterOptions) => void;
  sortBy?: SortByOption;
  onChangeSortBy?: (sortBy: SortByOption) => void;
}

export function ShowingFilterBar({
  filters,
  onChangeFilters,
  sortBy,
  onChangeSortBy,
}: ShowingFilterBarProps) {
  const toggleTag = (tagId: string) => {
    const exists = filters.selectedTags.includes(tagId);
    const newTags = exists
      ? filters.selectedTags.filter((t) => t !== tagId)
      : [...filters.selectedTags, tagId];
    onChangeFilters({ ...filters, selectedTags: newTags });
  };

  const selectTime = (timeId: WebShowingFilterOptions["timeWindow"]) => {
    onChangeFilters({ ...filters, timeWindow: timeId });
  };

  const activeCount =
    filters.selectedTags.length + (filters.timeWindow !== "all" ? 1 : 0);

  const resetFilters = () => {
    onChangeFilters({ selectedTags: [], timeWindow: "all" });
  };

  return (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <div className="text-muted-foreground mr-1 flex items-center gap-1.5 text-xs font-semibold">
        <Filter className="h-3.5 w-3.5" />
        <span>Filter:</span>
      </div>

      {/* Active count & Reset */}
      {activeCount > 0 && (
        <button
          type="button"
          onClick={resetFilters}
          className="bg-primary/20 text-primary border-primary/30 hover:bg-primary/30 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold transition-colors"
        >
          <span>✕ Zurücksetzen ({activeCount})</span>
        </button>
      )}

      {/* Format Tags */}
      {TAG_OPTIONS.map((opt) => {
        const isSelected = filters.selectedTags.includes(opt.id);
        return (
          <button
            key={`web-filter-tag-${opt.id}`}
            type="button"
            aria-pressed={isSelected}
            onClick={() => toggleTag(opt.id)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition-all ${
              isSelected
                ? "bg-primary text-primary-foreground border-primary shadow-sm"
                : "bg-muted/60 text-foreground border-border/60 hover:bg-muted"
            }`}
          >
            {opt.label}
          </button>
        );
      })}

      <div className="bg-border/60 mx-1 hidden h-4 w-[1px] sm:block" />

      {/* Time Windows */}
      {TIME_OPTIONS.filter((t) => t.id !== "all").map((timeOpt) => {
        const isSelected = filters.timeWindow === timeOpt.id;
        return (
          <button
            key={`web-filter-time-${timeOpt.id}`}
            type="button"
            aria-pressed={isSelected}
            onClick={() => selectTime(isSelected ? "all" : timeOpt.id)}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-all ${
              isSelected
                ? "border-amber-600 bg-amber-600 text-white shadow-sm dark:border-amber-500 dark:bg-amber-500 dark:text-amber-950"
                : "bg-muted/60 text-foreground border-border/60 hover:bg-muted"
            }`}
          >
            <Clock className="h-3 w-3" />
            <span>{timeOpt.label}</span>
          </button>
        );
      })}

      {/* Sort Options */}
      {sortBy && onChangeSortBy && (
        <>
          <div className="bg-border/60 mx-1 hidden h-4 w-[1px] sm:block" />
          <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-semibold sm:ml-auto">
            <ArrowUpDown className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sortierung:</span>
            <select
              aria-label="Filme sortieren"
              value={sortBy}
              onChange={(event) =>
                onChangeSortBy(
                  event.target.value === "name" ? "name" : "popularity",
                )
              }
              className="bg-background border-border focus-visible:ring-ring min-h-9 rounded-lg border px-2 text-xs focus-visible:ring-2 focus-visible:outline-none"
            >
              <option value="popularity">Beliebtheit</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
        </>
      )}
    </div>
  );
}
