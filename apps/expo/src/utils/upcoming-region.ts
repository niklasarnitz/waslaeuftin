const regions = {
  "Europe/London": "GB",
  "Europe/Dublin": "IE",
  "Europe/Vienna": "AT",
  "Europe/Berlin": "DE",
  "Europe/Rome": "IT",
  "Europe/Copenhagen": "DK",
} as const;

export type UpcomingRegion = (typeof regions)[keyof typeof regions];
const supported = new Set<string>(Object.values(regions));

export function upcomingRegion(
  country: string | null | undefined,
  locale: string,
  timeZone: string,
) {
  const code = country?.toUpperCase();
  if (code && supported.has(code)) return code;
  // The phone's local time zone can follow travel even if its locale does not.
  const local = Object.entries(regions).find(([zone]) => zone === timeZone);
  if (local) return local[1];
  const region = /^[a-z]{2,3}(?:-[a-z]{4})?-([a-z]{2})\b/i
    .exec(locale)?.[1]
    ?.toUpperCase();
  return region && supported.has(region) ? region : "DE";
}
