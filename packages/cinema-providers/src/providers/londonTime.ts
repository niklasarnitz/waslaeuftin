import moment from "moment-timezone";

// Moment silently moves a missing spring hour and chooses the first autumn
// occurrence. A provider without an offset cannot disambiguate either case.
export function parseLondonTime(value: string): Date {
  const format = "YYYY-MM-DDTHH:mm:ss";
  const start = moment.tz(value, format, true, "Europe/London");
  if (
    !start.isValid() ||
    start.format(format) !== value ||
    start.clone().add(1, "hour").format(format) === value ||
    start.clone().subtract(1, "hour").format(format) === value
  )
    throw new Error("Invalid or ambiguous London showtime");
  return start.toDate();
}
