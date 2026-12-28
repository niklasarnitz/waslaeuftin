export const SCHEDULE_TIME_ZONE = "Europe/Berlin";

export const getScheduleTimeZone = (country: string) =>
  country === "DENMARK"
    ? "Europe/Copenhagen"
    : country === "ITALY"
      ? "Europe/Rome"
      : country === "IRELAND"
        ? "Europe/Dublin"
        : country === "UNITED_KINGDOM"
          ? "Europe/London"
          : SCHEDULE_TIME_ZONE;

export function createScheduleDate(
  dayOffset = 0,
  from = new Date(),
  timeZone = SCHEDULE_TIME_ZONE,
): Date {
  const { year, month, day } = getZonedParts(from, timeZone);

  // Use noon UTC as a stable instant that still falls on the intended local
  // calendar day, avoiding local-midnight timezone shifts in serialized queries.
  return new Date(Date.UTC(year, month - 1, day + dayOffset, 12));
}

export function isSameScheduleDay(
  left: Date,
  right: Date,
  timeZone = SCHEDULE_TIME_ZONE,
): boolean {
  return scheduleDateKey(left, timeZone) === scheduleDateKey(right, timeZone);
}

/**
 * Normalizes a date to a stable instant on its cinema-local calendar day.
 * This ensures that queries sent to tRPC on the same day share the exact same Date representation
 * in their query keys, guaranteeing cache hits.
 */
export function normalizeToStartOfDay(
  date: Date,
  timeZone = SCHEDULE_TIME_ZONE,
): Date {
  return createScheduleDate(0, date, timeZone);
}

const zonedPartsFormatters = new Map<string, Intl.DateTimeFormat>();

const getZonedParts = (date: Date, timeZone: string) => {
  let formatter = zonedPartsFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    zonedPartsFormatters.set(timeZone, formatter);
  }

  const values = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
};

const toDate = (value: Date | string) =>
  value instanceof Date ? value : new Date(value);

export function scheduleDateKey(
  value: Date | string,
  timeZone = SCHEDULE_TIME_ZONE,
) {
  const { year, month, day } = getZonedParts(toDate(value), timeZone);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseScheduleDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && scheduleDateKey(date) === value
    ? date
    : undefined;
}

// Installed links can name a day using the old Berlin-midnight ISO instant.
export function parseProgrammeDate(value?: string) {
  const day = parseScheduleDate(value);
  if (day) return day;
  if (
    !value ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !parseScheduleDate(value.slice(0, 10))
  )
    return undefined;
  const legacy = new Date(value);
  return Number.isFinite(legacy.getTime())
    ? createScheduleDate(0, legacy)
    : undefined;
}

/**
 * Hour (0-23) of a showing in its cinema's time zone. Showings are stored as
 * absolute instants; the API adds the cinema's `timeZone` to each one.
 */
export function getHoursInTimeZone(
  dateTime: Date | string,
  timeZone: string = SCHEDULE_TIME_ZONE,
): number {
  return getZonedParts(toDate(dateTime), timeZone).hour;
}

/** "HH:mm" in the given time zone (the cinema's, not the viewer's). */
export function formatTime(
  dateTimeStr: Date | string,
  timeZone: string = SCHEDULE_TIME_ZONE,
): string {
  const d = toDate(dateTimeStr);
  if (isNaN(d.getTime())) return "??:??";
  const { hour, minute } = getZonedParts(d, timeZone);
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  // Distinguish the repeated hour on the British and Irish autumn clock change.
  if (
    (timeZone === "Europe/London" || timeZone === "Europe/Dublin") &&
    hour === 1
  ) {
    if (getHoursInTimeZone(new Date(d.getTime() + 3_600_000), timeZone) === 1)
      return `${time} ${timeZone === "Europe/Dublin" ? "IST" : "BST"}`;
    if (getHoursInTimeZone(new Date(d.getTime() - 3_600_000), timeZone) === 1)
      return `${time} GMT`;
  }
  return time;
}

/**
 * "HH:mm" for showings today, otherwise "DD.MM. HH:mm", both in the given time
 * zone (the cinema's, not the viewer's).
 */
export function formatShowingTime(
  dateTimeStr: Date | string,
  timeZone: string = SCHEDULE_TIME_ZONE,
  english = timeZone === "Europe/London" || timeZone === "Europe/Dublin",
): string {
  const d = toDate(dateTimeStr);
  if (isNaN(d.getTime())) return "??:??";

  const showing = getZonedParts(d, timeZone);
  const now = getZonedParts(new Date(), timeZone);
  const isToday =
    showing.day === now.day &&
    showing.month === now.month &&
    showing.year === now.year;

  const time = formatTime(d, timeZone);

  if (isToday) {
    return time;
  }

  const day = String(showing.day).padStart(2, "0");
  const month = String(showing.month).padStart(2, "0");
  if (english) return `${day}/${month} ${time}`;
  return `${day}.${month}. ${time}`;
}

export function formatDistance(
  distanceKm: number | null | undefined,
): string | null {
  if (distanceKm === null || distanceKm === undefined) return null;
  if (distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)} m`;
  }
  return `${distanceKm.toFixed(1)} km`;
}
