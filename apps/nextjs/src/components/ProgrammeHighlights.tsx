import Link from "next/link";
import moment from "moment-timezone";

import type { buildHighlights } from "@waslaeuftin/helpers/programme";
import { ProgrammePicks } from "@waslaeuftin/components/ProgrammePicks";
import { getScheduleTimeZone } from "@waslaeuftin/core/date";
import { listingPath } from "@waslaeuftin/helpers/seo";

export function ProgrammeHighlights({
  city,
  highlights,
  english = false,
}: {
  city: string;
  english?: boolean;
  highlights: ReturnType<typeof buildHighlights>;
}) {
  const sections = [
    {
      title: english ? `Tonight in ${city}` : `Heute Abend in ${city}`,
      note: english ? "From 18:00" : "Ab 18 Uhr",
      data: highlights.evening,
    },
    {
      title: english
        ? `Original versions in ${city}`
        : `Originalversion in ${city}`,
      note: english
        ? "Today · original and subtitled versions"
        : "Heute · OV und untertitelte Originalfassungen",
      data: highlights.original,
    },
    {
      title: english ? `Coming up in ${city}` : `Demnächst in ${city}`,
      note: english
        ? "From tomorrow · next 7 days"
        : "Ab morgen · nächste 7 Tage",
      data: highlights.upcoming,
    },
  ];
  return (
    <details className="border-border/60 mt-8 border-t pt-4">
      <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm font-medium">
        {english
          ? "Tonight, original versions and upcoming films"
          : "Abendprogramm, Originalfassungen und kommende Filme"}
      </summary>
      <div className="mt-4 grid gap-6 md:grid-cols-3">
        {sections.map((section) => (
          <section key={section.title} className="min-w-0">
            <h2 className="text-sm font-bold">{section.title}</h2>
            <p className="text-muted-foreground mt-1 text-xs">
              {section.note} · {section.data.count}{" "}
              {english ? "showings citywide" : "Vorstellungen stadtweit"}
            </p>
            <ProgrammePicks
              className="mt-3 space-y-3 text-sm"
              items={section.data.items.map((showing) => {
                const date = moment(showing.dateTime).tz(
                  getScheduleTimeZone(showing.cinema.country),
                );
                return {
                  cinemaId: showing.cinema.id,
                  content: (
                    <li key={showing.movie.id ?? showing.movie.name}>
                      <Link
                        className="font-semibold hover:underline"
                        href={listingPath(
                          "cinema",
                          showing.cinema.slug,
                          date.format("YYYY-MM-DD"),
                          showing.cinema.id,
                        )}
                      >
                        {showing.movie.name}
                      </Link>
                      <p className="text-muted-foreground text-xs">
                        {showing.cinema.name} ·{" "}
                        <time dateTime={showing.dateTime.toISOString()}>
                          {date
                            .locale(english ? "en" : "de")
                            .format(english ? "D MMM HH:mm" : "DD.MM. HH:mm")}
                        </time>
                      </p>
                    </li>
                  ),
                };
              })}
            />
            {section.data.count === 0 && (
              <p className="text-muted-foreground mt-3 text-xs">
                {english
                  ? "No matching showings currently listed."
                  : "Aktuell keine passenden Vorstellungen gemeldet."}
              </p>
            )}
          </section>
        ))}
      </div>
    </details>
  );
}
