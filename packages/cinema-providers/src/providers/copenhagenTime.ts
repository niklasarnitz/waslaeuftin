import moment from "moment-timezone";

export const danishMonths = [
  "januar",
  "februar",
  "marts",
  "april",
  "maj",
  "juni",
  "juli",
  "august",
  "september",
  "oktober",
  "november",
  "december",
];

// Offsetless wall times in the spring gap or autumn fold have no unique instant.
export function parseCopenhagenTime(value: string): Date {
  const format = "YYYY-MM-DDTHH:mm:ss";
  const start = moment.tz(value, format, true, "Europe/Copenhagen");
  if (
    !start.isValid() ||
    start.format(format) !== value ||
    start.clone().add(1, "hour").format(format) === value ||
    start.clone().subtract(1, "hour").format(format) === value
  )
    throw new Error("Invalid or ambiguous Copenhagen showtime");
  return start.toDate();
}
