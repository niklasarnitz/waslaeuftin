import { load } from "cheerio";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";

const sourceUrl = "https://www.teaterbio.dk/forestillinger?format=json";
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Herlev: invalid programme record");
  return value as Record<string, unknown>;
};

export async function getHerlevMovies(
  cinemaId: number,
  id: string,
): Promise<ProviderCatalog> {
  if (id !== "teaterbio" || !Number.isSafeInteger(cinemaId) || cinemaId <= 0)
    throw new Error("Herlev: invalid cinema");
  const response = await fetch(sourceUrl, {
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Herlev: HTTP ${response.status}`);
  const data = record(await response.json());
  if (
    record(data.collection).id !== "5d7f750d888dc609030ac7b4" ||
    record(data.website).timeZone !== "Europe/Copenhagen" ||
    !Array.isArray(data.upcoming)
  )
    throw new Error("Herlev: unexpected programme");
  const catalog: ProviderCatalog = {
    provider: "HerlevTeaterbio",
    movies: [],
    showings: [],
  };
  const fetchedAt = new Date().toISOString();
  const sessions = new Map<string, string>();
  for (const value of data.upcoming) {
    const event = record(value);
    if (typeof event.title !== "string")
      throw new Error("Herlev: missing event title");
    const title = load(event.title).text().trim();
    // No categories are supplied. Only the site's explicit film series are
    // verified here: not theatre, streamed lectures, concerts or art evenings
    // whose event time is doors/intro rather than the film's start.
    const match = /^(?:Søndagsfilm|Formiddagsfilm|Musikfilm):\s*(.+)$/i.exec(
      title,
    );
    if (!match || /\b(?:aflyst|cancelled)\b/i.test(title)) continue;
    const name = match[1]?.trim();
    if (
      !name ||
      typeof event.id !== "string" ||
      !/^[a-f0-9]{24}$/.test(event.id) ||
      typeof event.startDate !== "number" ||
      !Number.isSafeInteger(event.startDate) ||
      typeof event.fullUrl !== "string" ||
      !/^\/forestillinger\/[a-z0-9-]+$/.test(event.fullUrl)
    )
      throw new Error("Herlev: invalid film event");
    // Squarespace stores UTC epoch milliseconds, including editor subseconds.
    // Public calendar times have minute precision; never infer a year from now.
    const dateTime = new Date(Math.floor(event.startDate / 60_000) * 60_000);
    if (!Number.isFinite(dateTime.getTime()))
      throw new Error("Herlev: invalid date");
    const signature = JSON.stringify([
      name,
      event.fullUrl,
      dateTime.toISOString(),
    ]);
    const previous = sessions.get(event.id);
    if (previous && previous !== signature)
      throw new Error("Herlev: conflicting event ID");
    if (previous) continue;
    sessions.set(event.id, signature);
    if (dateTime.getTime() <= Date.now()) continue;
    const providerFilmId = `${id}:${event.id}`;
    const sourceMetadata = {
      sourceUrl,
      fetchedAt,
      eventId: event.id,
      timezone: "Europe/Copenhagen",
      identityScope: "calendar-event",
    };
    catalog.movies.push({
      cinemaId,
      provider: "HerlevTeaterbio",
      providerFilmId,
      name,
      sourceMetadata,
    });
    catalog.showings.push({
      cinemaId,
      provider: "HerlevTeaterbio",
      providerFilmId,
      providerSessionId: `${id}:${event.id}`,
      movieName: name,
      dateTime,
      // A matching public film page is safer than old/reused ticket links in
      // event descriptions. It also works for the door-only morning films.
      bookingUrl: `https://www.teaterbio.dk${event.fullUrl}`,
      sourceMetadata,
    });
  }
  // The mixed calendar is paginated. Neither this nor the legacy programme
  // promises a complete replacement window or implies ticket availability.
  return catalog;
}
