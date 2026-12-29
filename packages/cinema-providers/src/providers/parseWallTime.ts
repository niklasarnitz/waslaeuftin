import moment from "moment-timezone";

// Moment silently moves a missing spring hour and chooses the first autumn
// occurrence. A provider without an offset cannot disambiguate either case.
export function parseWallTime(
  value: string,
  zone: "Europe/London" | "Europe/Dublin" | "Europe/Rome" | "Europe/Berlin",
): Date {
  const format = "YYYY-MM-DDTHH:mm:ss";
  const start = moment.tz(value, format, true, zone);
  if (
    !start.isValid() ||
    start.format(format) !== value ||
    start.clone().add(1, "hour").format(format) === value ||
    start.clone().subtract(1, "hour").format(format) === value
  )
    throw new Error(
      zone === "Europe/London"
        ? "Invalid or ambiguous London showtime"
        : `Invalid or ambiguous ${zone.slice(7)} session time`,
    );
  return start.toDate();
}
