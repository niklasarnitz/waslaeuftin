import moment from "moment-timezone";

import { getScheduleTimeZone } from "@waslaeuftin/core/date";
import { freshness } from "@waslaeuftin/helpers/programme";

export function ProgrammeFreshness({
  updated,
  now = new Date(),
  country = "GERMANY",
  english = false,
}: {
  updated: Date | null;
  now?: Date;
  country?: string;
  english?: boolean;
}) {
  const status = freshness(updated, now);
  return (
    <span className="text-muted-foreground text-xs">
      {status === "unknown" ? (
        english ? (
          "Update time unknown"
        ) : (
          "Aktualisierungszeitpunkt unbekannt"
        )
      ) : (
        <>
          {english ? "Programme updated:" : "Programmstand:"}{" "}
          <time dateTime={updated!.toISOString()}>
            {moment(updated)
              .tz(getScheduleTimeZone(country))
              .locale(english ? "en" : "de")
              .format(english ? "D MMM YYYY HH:mm" : "DD.MM.YYYY HH:mm")}
          </time>
          {status === "stale" && (
            <span className="text-amber-700 dark:text-amber-400">
              {" "}
              {english
                ? "· Not updated for over 36 hours; please check showtimes with the cinema."
                : "· Seit über 36 Stunden nicht aktualisiert; bitte Spielzeiten beim Kino prüfen."}
            </span>
          )}
        </>
      )}
    </span>
  );
}
