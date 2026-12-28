import moment from "moment-timezone";

export interface LocalScreening {
  name: string;
  date: string;
  time: string;
  sourceUrl: string;
  filmId?: string;
  sessionId?: string;
}

// Short rolling calendars omit the year, including across December/January.
// Anchor each date to the nearest year, not the next occurrence of a past day.
export function programmeDate(day: number, month: number): string {
  const today = moment.tz("Europe/Copenhagen").startOf("day");
  const year = today.year();
  const nearest = [year, year - 1, year + 1]
    .map((y) => moment.tz([y, month - 1, day], "Europe/Copenhagen"))
    .filter((date) => date.isValid())
    .sort((a, b) => Math.abs(a.diff(today)) - Math.abs(b.diff(today)))[0];
  if (!nearest || Math.abs(nearest.diff(today, "days")) > 183)
    throw new Error("Invalid yearless Danish programme date");
  return nearest.format("YYYY-MM-DD");
}
