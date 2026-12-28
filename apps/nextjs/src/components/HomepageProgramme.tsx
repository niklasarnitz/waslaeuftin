import Link from "next/link";
import { ArrowRight } from "lucide-react";

import type { HomepageCity } from "@waslaeuftin/helpers/homepageProgramme";
import { getScheduleTimeZone } from "@waslaeuftin/api/internal/scheduleDay";
import { ProgrammePicks } from "@waslaeuftin/components/ProgrammePicks";
import { formatShowingTime, formatTime } from "@waslaeuftin/core/date";
import { programmeDayLabel } from "@waslaeuftin/helpers/programme";
import { listingPath, movieLabel } from "@waslaeuftin/helpers/seo";

export function HomepageProgramme({
  cities,
  date,
  english = false,
}: {
  cities: HomepageCity[];
  date?: string;
  english?: boolean;
}) {
  const linkClass =
    "focus-visible:ring-ring rounded-sm hover:underline focus-visible:ring-2 focus-visible:outline-none";
  return (
    <section aria-labelledby="homepage-programme" className="mt-8 sm:mt-10">
      <h2
        id="homepage-programme"
        className="text-lg font-bold tracking-tight sm:text-xl"
      >
        {date
          ? `${english ? "Showings" : "Vorstellungen"} ${programmeDayLabel(date, "GERMANY", undefined, true, english)}`
          : english
            ? "Upcoming showings by city"
            : "Nächste Vorstellungen nach Stadt"}
      </h2>
      {cities.length === 0 ? (
        <p className="text-muted-foreground mt-1 text-sm">
          {date
            ? english
              ? "No upcoming showings listed for this day. Choose another date."
              : "Für diesen Tag sind keine kommenden Vorstellungen gelistet. Wähle ein anderes Datum."
            : english
              ? "No upcoming showings currently listed."
              : "Aktuell sind keine kommenden Vorstellungen gelistet."}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground mt-1 text-sm">
            {english
              ? "A selection of cities with plenty of cinemas. All times are local."
              : "Eine Auswahl aus Städten mit vielen Kinos. Alle Zeiten sind Ortszeiten."}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {cities.map((city) => (
              <article
                key={city.slug}
                className="border-border/70 bg-card min-w-0 rounded-2xl border p-4 shadow-sm"
              >
                <h3 className="text-base font-bold tracking-tight">
                  <Link
                    href={listingPath("city", city.slug, date)}
                    className={`${linkClass} flex items-center justify-between gap-2`}
                  >
                    {english ? "Cinema in" : "Kino in"} {city.name}
                    <ArrowRight
                      aria-hidden="true"
                      className="text-primary h-4 w-4 shrink-0"
                    />
                  </Link>
                </h3>
                <ProgrammePicks
                  className="divide-border/60 mt-2 divide-y"
                  items={city.showings.map((showing) => {
                    const timeZone = getScheduleTimeZone(showing.country);
                    return {
                      cinemaId: showing.cinemaId,
                      content: (
                        <li
                          key={showing.id}
                          className="flex items-baseline gap-3 py-2 last:pb-0"
                        >
                          <time
                            dateTime={showing.dateTime.toISOString()}
                            className="text-primary w-12 shrink-0 text-sm font-bold tabular-nums"
                          >
                            {date
                              ? formatTime(showing.dateTime, timeZone)
                              : formatShowingTime(
                                  showing.dateTime,
                                  timeZone,
                                  english,
                                )}
                          </time>
                          <div className="min-w-0 text-sm">
                            <Link
                              href={`/movie/${showing.movieId}${date ? `?date=${date}` : ""}`}
                              className={`${linkClass} line-clamp-2 font-semibold`}
                            >
                              {movieLabel({
                                name: showing.movieName,
                                tmdbMetadata: showing,
                              })}
                            </Link>
                            <Link
                              href={listingPath(
                                "cinema",
                                showing.cinemaSlug,
                                date,
                                showing.cinemaId,
                              )}
                              className={`${linkClass} text-muted-foreground mt-0.5 block truncate text-xs`}
                            >
                              {showing.cinemaName}
                            </Link>
                          </div>
                        </li>
                      ),
                    };
                  })}
                />
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
