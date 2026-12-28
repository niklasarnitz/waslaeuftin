import {
  createScheduleDate,
  getScheduleTimeZone,
  scheduleDateKey,
} from "@waslaeuftin/core/date";
import { parseCalendarDate } from "@waslaeuftin/helpers/calendarDate";
import { parseProgrammeDate } from "@waslaeuftin/helpers/programme";

export function parseProgrammeCalendarDate(value: string) {
  const date = parseProgrammeDate(value);
  return date ? parseCalendarDate(scheduleDateKey(date)) : null;
}

// DayPicker uses device-local wall dates; schedule queries use noon UTC.
export function countryCalendarDate(
  offset = 0,
  country = "GERMANY",
  now = new Date(),
) {
  const timeZone = getScheduleTimeZone(country);
  return parseCalendarDate(
    scheduleDateKey(createScheduleDate(offset, now, timeZone), timeZone),
  )!;
}
