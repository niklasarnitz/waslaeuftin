import moment from "moment-timezone";

import type { Countries, Prisma } from "@waslaeuftin/db";
import {
  createScheduleDate,
  SCHEDULE_TIME_ZONE as DEFAULT_SCHEDULE_TIME_ZONE,
  getScheduleTimeZone,
  scheduleDateKey,
} from "@waslaeuftin/core/date";

export { getScheduleTimeZone };
const OTHER_TIME_ZONE_COUNTRIES: Countries[] = [
  "UNITED_KINGDOM",
  "IRELAND",
  "ITALY",
  "DENMARK",
];

/**
 * Start and end of the schedule day `date` in `timeZone`: the same calendar
 * day, bounded by the cinema's local midnight. Without a date, today in
 * `timeZone`.
 */
export const getScheduleDayRange = (
  date: Date | undefined,
  timeZone: string,
) => {
  const day = date
    ? moment.tz(scheduleDateKey(date), timeZone)
    : moment.tz(timeZone);

  return {
    gte: day.clone().startOf("day").toDate(),
    lt: day.clone().startOf("day").add(1, "day").toDate(),
  };
};

export function scheduleMidnight(from: Date, offset: number, zone: string) {
  return getScheduleDayRange(createScheduleDate(offset, from, zone), zone).gte;
}

// Explicit days are noon UTC; without one, today can differ across cinemas.
export function getScheduleWeekFilter(now: Date, start = now) {
  return {
    isListed: true,
    OR: [
      {
        country: { notIn: OTHER_TIME_ZONE_COUNTRIES },
        zone: DEFAULT_SCHEDULE_TIME_ZONE,
      },
      ...OTHER_TIME_ZONE_COUNTRIES.map((country) => ({
        country,
        zone: getScheduleTimeZone(country),
      })),
    ].map(({ country, zone }) => ({
      cinema: { country },
      dateTime: {
        gt: now,
        gte: scheduleMidnight(start, 0, zone),
        lt: scheduleMidnight(start, 7, zone),
      },
    })),
  } satisfies Prisma.ShowingWhereInput;
}

/**
 * Showings on the schedule day `date`, where each showing's day is bounded by
 * its cinema's local midnight (so a 23:30 showing in London stays on its day).
 */
export const getScheduleDayShowingFilter = (
  date: Date | undefined,
): Prisma.ShowingWhereInput => ({
  isListed: true,
  OR: [
    {
      cinema: { country: { notIn: OTHER_TIME_ZONE_COUNTRIES } },
      dateTime: getScheduleDayRange(date, DEFAULT_SCHEDULE_TIME_ZONE),
    },
    ...OTHER_TIME_ZONE_COUNTRIES.map((country) => ({
      cinema: { country },
      dateTime: getScheduleDayRange(date, getScheduleTimeZone(country)),
    })),
  ],
});

/**
 * Adds the cinema's time zone to its showings. Showings are stored as
 * instants; clients format them in this zone, so a cinema shows its local
 * time wherever the viewer is.
 */
export const withScheduleTimeZone = <T extends object>(
  showings: T[],
  country: Countries,
): (T & { timeZone: string })[] => {
  const timeZone = getScheduleTimeZone(country);
  return showings.map((showing) => ({ ...showing, timeZone }));
};
