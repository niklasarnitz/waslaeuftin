import {
  createScheduleDate,
  parseProgrammeDate,
  parseScheduleDate,
  scheduleDateKey,
} from "@waslaeuftin/core/date";

// Calendar dates are wall dates in the picker, not UTC instants.
export function validDateParam(params: URLSearchParams) {
  const dates = params.getAll("date");
  return dates.length === 1 && dates[0] && parseProgrammeDate(dates[0])
    ? dates[0]
    : undefined;
}

export function parseCalendarDate(value: string): Date | null {
  const date = parseScheduleDate(value);
  return date
    ? new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12)
    : null;
}

export function serializeCalendarDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function scheduleCalendarDate(offset = 0, now = new Date()): Date {
  return parseCalendarDate(scheduleDateKey(createScheduleDate(offset, now)))!;
}
