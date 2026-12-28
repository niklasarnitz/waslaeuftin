import type { ListingShowing } from "@waslaeuftin/core";
import { SCHEDULE_TIME_ZONE, scheduleDateKey } from "@waslaeuftin/core/date";

export {
  parseProgrammeDate,
  parseScheduleDate,
  scheduleDateKey,
} from "@waslaeuftin/core/date";

export function groupShowingDays(showings: ListingShowing[], english = false) {
  const groups = new Map<
    string,
    { label: string; showings: ListingShowing[] }
  >();
  for (const showing of [...showings].sort(
    (a, b) => new Date(a.dateTime).getTime() - new Date(b.dateTime).getTime(),
  )) {
    const timeZone = showing.timeZone ?? SCHEDULE_TIME_ZONE;
    const day = scheduleDateKey(showing.dateTime, timeZone);
    let group = groups.get(day);
    if (!group) {
      group = {
        label: new Intl.DateTimeFormat(english ? "en-GB" : "de-DE", {
          dateStyle: "full",
          timeZone,
        }).format(new Date(showing.dateTime)),
        showings: [],
      };
      groups.set(day, group);
    }
    group.showings.push(showing);
  }
  return [...groups.entries()];
}
