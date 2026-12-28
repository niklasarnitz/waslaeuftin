"use client";

import Link from "next/link";

import type { ListingCinemaEntry } from "@waslaeuftin/core";
import { PinnedCinemaStar } from "@waslaeuftin/components/movie-listing/CinemaShowingsCard";
import { ScreeningFilters } from "@waslaeuftin/components/movie-listing/ScreeningFilters";
import {
  FinishTimeNote,
  ShowingTimePill,
} from "@waslaeuftin/components/movie-listing/ShowingTimePill";
import { isShowingMatchingFilters, useShowingFilters } from "@waslaeuftin/core";
import { SCHEDULE_TIME_ZONE, scheduleDateKey } from "@waslaeuftin/core/date";
import { cinemaPreferenceScore } from "@waslaeuftin/helpers/programmePreferences";
import { listingPath } from "@waslaeuftin/helpers/seo";
import { useCinemaPreferences } from "@waslaeuftin/hooks/useCinemaPreferences";

const dayLabel = new Intl.DateTimeFormat("de-DE", {
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  timeZone: SCHEDULE_TIME_ZONE,
});

export function MovieWeek({
  movieName,
  days,
  entries,
  runtime,
}: {
  movieName: string;
  days: string[];
  entries: ListingCinemaEntry[];
  runtime?: number | null;
}) {
  const { preferences, exclusions, toggleExclusion } = useCinemaPreferences();
  const { filters, toggleTag, resetFilters } = useShowingFilters();
  const hidden = exclusions.filter(({ id }) =>
    entries.some(({ cinema }) => cinema.id === id),
  );
  const visible = entries.filter(
    ({ cinema }) => !hidden.some(({ id }) => id === cinema.id),
  );
  const rows = visible
    .map((entry) => ({
      ...entry,
      showings: entry.showings.filter((showing) =>
        isShowingMatchingFilters(
          showing.dateTime,
          [...(showing.tags ?? []), ...(showing.showingAdditionalData ?? [])],
          filters,
          showing.timeZone,
        ),
      ),
    }))
    .filter((entry) => entry.showings.length > 0)
    .map((entry) => {
      const byDay: Record<string, ListingCinemaEntry["showings"]> = {};
      for (const showing of entry.showings) {
        const key = scheduleDateKey(showing.dateTime, showing.timeZone);
        (byDay[key] ??= []).push(showing);
      }
      return {
        cinema: entry.cinema,
        score: cinemaPreferenceScore(entry, preferences),
        byDay,
      };
    })
    .sort((a, b) => b.score - a.score);

  return (
    <>
      {hidden.length > 0 && (
        <details className="text-muted-foreground text-sm">
          <summary className="cursor-pointer">
            {hidden.length}{" "}
            {hidden.length === 1 ? "Kino ausgeblendet" : "Kinos ausgeblendet"}
          </summary>
          {hidden.map((cinema) => (
            <button
              key={cinema.id}
              className="text-primary block py-2 hover:underline"
              onClick={() => toggleExclusion(cinema)}
            >
              {cinema.name} wieder einblenden
            </button>
          ))}
        </details>
      )}
      {visible.length > 0 && (
        <div className="flex flex-wrap items-start gap-2">
          <details className="group min-w-0 open:w-full open:space-y-3 open:rounded-xl open:border open:p-3">
            <summary className="text-primary cursor-pointer py-1 text-sm font-semibold">
              Fassung, Format, Barrierefreiheit & Tickets
              {filters.selectedTags.length
                ? ` (${filters.selectedTags.length})`
                : ""}
            </summary>
            <ScreeningFilters
              selected={filters.selectedTags}
              toggle={toggleTag}
            />
          </details>
          {filters.selectedTags.length > 0 && (
            <button
              type="button"
              className="text-primary py-1 text-sm hover:underline"
              onClick={resetFilters}
            >
              Filter zurücksetzen
            </button>
          )}
        </div>
      )}
      {rows.length === 0 ? (
        <p>
          {visible.length
            ? "Keine Vorstellungen für diese Filter."
            : hidden.length
              ? "Alle Kinos mit Vorstellungen sind ausgeblendet."
              : "Keine Vorstellungen in dieser Auswahl. Wähle eine andere Stadt oder ein anderes Datum."}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground text-xs">
            Ortszeiten · Unterstrichene Zeiten führen zum Kino. Für andere
            Zeiten liegt kein Buchungslink vor.
          </p>
          {runtime && runtime > 0 ? <FinishTimeNote /> : null}
          <div className="lg:bg-border lg:grid lg:grid-cols-[1.35fr_repeat(7,minmax(0,1fr))] lg:gap-px lg:overflow-clip lg:rounded-xl lg:border">
            <div className="bg-muted hidden p-3 text-sm font-semibold lg:block">
              Kino
            </div>
            {days.map((day, column) => {
              const playing = rows.some((row) => row.byDay[day]);
              return (
                <section
                  key={day}
                  className="mb-4 overflow-hidden rounded-xl border lg:contents"
                >
                  <h3
                    className="bg-muted px-3 py-2 text-sm font-bold lg:p-3 lg:text-center"
                    style={{ gridColumn: column + 2, gridRow: 1 }}
                  >
                    {dayLabel.format(new Date(day))}
                  </h3>
                  {!playing && (
                    <p className="text-muted-foreground p-3 text-sm lg:hidden">
                      {filters.selectedTags.length
                        ? "Keine passenden Vorstellungen"
                        : "Keine Vorstellungen gelistet"}
                    </p>
                  )}
                  {rows.map(({ cinema, byDay }, row) => {
                    const times = byDay[day];
                    const venue = (
                      <Link
                        prefetch={false}
                        className="text-sm font-semibold wrap-anywhere hover:underline"
                        href={listingPath(
                          "cinema",
                          cinema.slug,
                          day,
                          cinema.id,
                        )}
                      >
                        {preferences.pinnedIds.includes(cinema.id) && (
                          <PinnedCinemaStar />
                        )}{" "}
                        {cinema.name}
                        <span className="text-muted-foreground ml-1 text-xs font-normal lg:ml-0 lg:block">
                          {cinema.city?.name}
                        </span>
                      </Link>
                    );
                    return (
                      <div key={cinema.id} className="lg:contents">
                        {column === 0 && (
                          <div
                            className="bg-background hidden p-3 lg:block"
                            style={{ gridRow: row + 2, gridColumn: 1 }}
                          >
                            {venue}
                          </div>
                        )}
                        <div
                          className={`bg-background border-t p-3 lg:block lg:border-0 lg:p-2 ${times ? "" : "hidden"}`}
                          style={{ gridRow: row + 2, gridColumn: column + 2 }}
                        >
                          <div className="mb-2 lg:hidden">{venue}</div>
                          <div className="flex flex-wrap items-start gap-1.5 lg:justify-center">
                            {times?.map((showing) => (
                              <ShowingTimePill
                                compact
                                key={showing.id}
                                showing={showing}
                                movieName={movieName}
                                cinemaName={cinema.name}
                                preferences={preferences}
                                runtime={runtime}
                              />
                            )) ?? (
                              <span className="text-muted-foreground text-sm">
                                –
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
