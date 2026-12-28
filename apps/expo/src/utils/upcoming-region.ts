export function upcomingRegion(
  country: string | null | undefined,
  locale: string,
  timeZone: string,
) {
  const code = country?.toUpperCase();
  if (code === "GB" || code === "IE" || code === "AT" || code === "DE")
    return code;
  // The phone's local time zone can follow travel even if its locale does not.
  if (timeZone === "Europe/Dublin") return "IE";
  if (timeZone === "Europe/London") return "GB";
  if (timeZone === "Europe/Vienna") return "AT";
  if (timeZone === "Europe/Berlin") return "DE";
  return (
    /^[a-z]{2,3}(?:-[a-z]{4})?-(GB|IE|AT|DE)\b/i
      .exec(locale)?.[1]
      ?.toUpperCase() ?? "DE"
  );
}
