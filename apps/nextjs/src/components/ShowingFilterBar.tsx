"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import {
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ChevronDown,
  Clock3,
  EyeOff,
  Film,
  Star,
} from "lucide-react";

import type { CinemaChoice } from "@waslaeuftin/hooks/useCinemaPreferences";
import type { Programme } from "@waslaeuftin/hooks/useProgramme";
import { CinemaFilterBar } from "@waslaeuftin/components/movie-listing/CinemaFilterBar";
import { ScreeningFilters } from "@waslaeuftin/components/movie-listing/ScreeningFilters";
import { SaveSearch } from "@waslaeuftin/components/SaveSearch";
import { UrlDatePicker } from "@waslaeuftin/components/UrlDatePicker";
import { TIME_OPTIONS } from "@waslaeuftin/core";
import { FORMATS } from "@waslaeuftin/helpers/programmePreferences";
import { useEnglish } from "@waslaeuftin/lib/language";

const VIEWS = [
  { id: "films", label: "Filme", english: "Films", icon: Film },
  { id: "times", label: "Uhrzeit", english: "Time", icon: Clock3 },
] as const;

const controlClass =
  "border-border bg-background focus-visible:ring-ring h-10 min-w-0 rounded-lg border px-2.5 text-xs font-medium focus-visible:ring-2 focus-visible:outline-none sm:text-sm";

const versions = [
  ["any", "Keine Präferenz", "No preference"],
  ["de", "Deutsch", "German"],
  ["en", "Englisch", "English"],
  ["ov", "Originalversion (OV)", "Original version (OV)"],
  ["omu", "Original mit Untertiteln (OmU)", "Original with subtitles (OmU)"],
] as const;

/** Toggles for the listed cinemas. Chosen cinemas are always shown, even when
 * they are not part of the current listing.
 */
export function CinemaChoices({
  legend,
  icon: Icon,
  cinemas,
  chosen,
  onToggle,
}: {
  legend: string;
  icon: LucideIcon;
  cinemas: CinemaChoice[];
  chosen: CinemaChoice[];
  onToggle: (cinema: CinemaChoice) => void;
}) {
  const [allCinemas, setAllCinemas] = useState(false);
  const english = useEnglish();
  const isChosen = (id: number) => chosen.some((cinema) => cinema.id === id);

  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {[
          ...cinemas.filter(
            (cinema, index) => allCinemas || index < 5 || isChosen(cinema.id),
          ),
          ...chosen.filter(({ id }) => !cinemas.some((c) => c.id === id)),
        ].map((cinema) => {
          const pressed = isChosen(cinema.id);
          return (
            <button
              key={cinema.id}
              type="button"
              aria-pressed={pressed}
              onClick={() => onToggle(cinema)}
              className={`focus-visible:ring-ring inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-left text-xs font-medium focus-visible:ring-2 ${pressed ? "border-primary/40 bg-primary/10 text-primary" : "border-border hover:bg-muted"}`}
            >
              <Icon
                aria-hidden="true"
                className={`size-3.5 shrink-0 ${pressed && Icon === Star ? "fill-current" : ""}`}
              />
              {cinema.name}
            </button>
          );
        })}
        {cinemas.length > 5 && (
          <button
            type="button"
            aria-expanded={allCinemas}
            onClick={() => setAllCinemas(!allCinemas)}
            className="text-primary min-h-9 px-2 text-xs font-medium hover:underline"
          >
            {allCinemas
              ? english
                ? "Show fewer"
                : "Weniger anzeigen"
              : english
                ? `Show all ${cinemas.length} cinemas`
                : `Alle ${cinemas.length} Kinos anzeigen`}
          </button>
        )}
      </div>
    </fieldset>
  );
}

interface ShowingFilterBarProps {
  programme: Programme;
  country?: string;
  /** Area controls, shown first in the filter panel. */
  children?: ReactNode;
}

export function ShowingFilterBar({
  programme,
  country = "GERMANY",
  children,
}: ShowingFilterBarProps) {
  const english = useEnglish();
  const panelId = useId();
  const preferencesId = useId();
  const [panel, setPanel] = useState<"filters" | "preferences" | null>(null);
  const expanded = panel === "filters";
  const { filters, selectedIds, sortBy, view, preferences, pins, exclusions } =
    programme;
  const hiddenCount =
    programme.cinemas.length - programme.visibleCinemas.length;
  const panelFilterCount = selectedIds.length + filters.selectedTags.length;
  const hasPreferences =
    pins.length > 0 ||
    exclusions.length > 0 ||
    preferences.language !== "any" ||
    preferences.format !== "any";
  const SortIcon = sortBy === "name" ? ArrowDownAZ : ArrowDownWideNarrow;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <UrlDatePicker compact country={country} />
        <div
          role="group"
          aria-label={english ? "View" : "Ansicht"}
          className="border-border bg-muted/60 flex h-10 gap-0.5 rounded-lg border p-0.5"
        >
          {VIEWS.map(({ id, label, english: englishLabel, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => programme.setView(id)}
              className={`focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-md px-3 text-xs font-semibold focus-visible:ring-2 focus-visible:outline-none sm:text-sm ${
                view === id
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-background hover:text-foreground"
              }`}
            >
              <Icon aria-hidden="true" className="h-3.5 w-3.5" />
              {english ? englishLabel : label}
            </button>
          ))}
        </div>
        <select
          aria-label={english ? "Showing start time" : "Vorstellungsbeginn"}
          value={filters.timeWindow}
          onChange={(event) =>
            programme.selectTime(
              event.target.value as typeof filters.timeWindow,
            )
          }
          className={`${controlClass} ${filters.timeWindow !== "all" ? "border-primary text-primary" : ""}`}
        >
          {TIME_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {english
                ? option.id === "all"
                  ? "Any time"
                  : `From ${option.id}:00`
                : option.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setPanel(expanded ? null : "filters")}
          className={`${controlClass} inline-flex items-center gap-1.5`}
        >
          {english ? "Filters" : "Filter"}
          {panelFilterCount > 0 && (
            <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-xs">
              {panelFilterCount}
              <span className="sr-only"> {english ? "active" : "aktiv"}</span>
            </span>
          )}
          <ChevronDown
            aria-hidden="true"
            className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </button>
        <button
          type="button"
          aria-expanded={panel === "preferences"}
          aria-controls={preferencesId}
          onClick={() =>
            setPanel(panel === "preferences" ? null : "preferences")
          }
          className={`${controlClass} inline-flex items-center gap-1.5 ${hasPreferences ? "border-primary/50 text-primary" : ""}`}
        >
          <Star
            aria-hidden="true"
            className={`size-4 ${hasPreferences ? "fill-current" : ""}`}
          />
          {english ? "Preferences" : "Vorlieben"}
        </button>
        {/* The timeline is always sorted by time. */}
        {view === "films" && (
          <div className="relative ml-auto">
            <SortIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-3 left-3 size-4 sm:hidden"
            />
            <select
              aria-label={english ? "Sort films" : "Filme sortieren"}
              value={sortBy}
              onChange={(event) =>
                programme.setSortBy(
                  event.target.value === "name" ? "name" : "popularity",
                )
              }
              className={`${controlClass} sm:text-foreground [&>option]:text-foreground w-10 appearance-none text-transparent sm:w-auto sm:appearance-auto`}
            >
              <option value="popularity">
                {english ? "Popularity" : "Beliebtheit"}
              </option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
        )}
      </div>

      {hiddenCount > 0 && (
        <p className="text-muted-foreground mt-2 text-xs">
          {hiddenCount === programme.cinemas.length
            ? english
              ? "All cinemas in this selection are hidden."
              : "Alle Kinos dieser Auswahl sind ausgeblendet."
            : english
              ? `${hiddenCount} ${hiddenCount === 1 ? "cinema" : "cinemas"} hidden.`
              : `${hiddenCount} ${hiddenCount === 1 ? "Kino" : "Kinos"} ausgeblendet.`}{" "}
          <button
            type="button"
            aria-expanded={panel === "preferences"}
            aria-controls={preferencesId}
            onClick={() => setPanel("preferences")}
            className="text-primary focus-visible:ring-ring min-h-8 rounded-md font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            {english
              ? "Manage hidden cinemas"
              : "Ausgeblendete Kinos verwalten"}
          </button>
        </p>
      )}

      <div
        id={preferencesId}
        hidden={panel !== "preferences"}
        className="border-border bg-background/80 mt-2 space-y-3 rounded-xl border p-3 sm:p-4"
      >
        {panel === "preferences" && (
          <>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {english
                ? "Preferred cinemas, versions and formats appear first in the film view. Hidden cinemas stay off the lists until you restore them here; their own pages remain available. Saved locally and optionally in your account."
                : "Bevorzugte Kinos, Fassungen und Formate erscheinen in der Filmansicht zuerst. Ausgeblendete Kinos fehlen in den Listen, bis du sie hier wieder einblendest; ihre eigene Seite bleibt erreichbar. Lokal und auf Wunsch im Konto gespeichert."}
            </p>
            <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {english ? "Preferred version" : "Bevorzugte Fassung"}
              <select
                value={preferences.language}
                className={`${controlClass} max-w-full`}
                onChange={(event) => {
                  const version = versions.find(
                    ([key]) => key === event.target.value,
                  );
                  if (version) programme.setLanguage(version[0]);
                }}
              >
                {versions.map(([key, label, englishLabel]) => (
                  <option key={key} value={key}>
                    {english ? englishLabel : label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {english ? "Preferred format" : "Bevorzugtes Format"}
              <select
                className={`${controlClass} max-w-full`}
                value={preferences.format ?? "any"}
                onChange={(event) => {
                  const format = FORMATS.find(
                    (tag) => tag === event.target.value,
                  );
                  if (format) programme.setFormat(format);
                }}
              >
                {FORMATS.map((format) => (
                  <option key={format} value={format}>
                    {format === "any"
                      ? english
                        ? "No preference"
                        : "Keine Präferenz"
                      : format}
                  </option>
                ))}
              </select>
            </label>
            <CinemaChoices
              legend={english ? "Pin cinemas" : "Kinos anheften"}
              icon={Star}
              cinemas={programme.cinemas}
              chosen={pins}
              onToggle={programme.togglePin}
            />
            <CinemaChoices
              legend={english ? "Hide cinemas" : "Kinos ausblenden"}
              icon={EyeOff}
              cinemas={programme.cinemas}
              chosen={exclusions}
              onToggle={programme.toggleExclusion}
            />
          </>
        )}
      </div>
      <div
        id={panelId}
        hidden={!expanded}
        className="border-border bg-background/60 mt-2 space-y-3 rounded-xl border p-3 sm:p-4"
      >
        {children}
        {programme.visibleCinemas.length > 1 && (
          <CinemaFilterBar
            options={programme.visibleCinemas}
            selectedIds={selectedIds}
            onToggle={programme.toggleCinema}
            onClear={programme.clearSelection}
          />
        )}
        <ScreeningFilters
          selected={filters.selectedTags}
          toggle={programme.toggleTag}
        />
        {programme.hasFilters && (
          <button
            type="button"
            onClick={programme.reset}
            className="text-primary focus-visible:ring-ring min-h-8 rounded-md text-xs font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            {english ? "Reset all filters" : "Alle Filter zurücksetzen"}
          </button>
        )}
        {expanded && <SaveSearch programme={programme} />}
      </div>
    </div>
  );
}
