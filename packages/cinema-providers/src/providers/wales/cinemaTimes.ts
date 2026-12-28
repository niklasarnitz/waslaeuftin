import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { load } from "cheerio";
import moment from "moment-timezone";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { fetchTextWithBun } from "@waslaeuftin/cinema-providers/internal/fetchText";
import { parseLondonTime } from "@waslaeuftin/cinema-providers/internal/providers/londonTime";

type Provider = "CineworldUK" | "OdeonUK";
// Directory ID -> public listings page, official Vista checkout site, page heading.
const sites: Record<Provider, Record<string, [string, string, string]>> = {
  CineworldUK: {
    X078M: ["cardiff/cinemas/cineworld-cardiff", "055", "Cineworld Cardiff"],
    X078T: [
      "cardiff/cinemas/newport-spytty-park",
      "026",
      "Cineworld Spytty Park",
    ],
    X06XE: [
      "north-wales/cinemas/cineworld-llandudno-junction",
      "053",
      "Cineworld Llandudno",
    ],
    X0VHP: [
      "north-wales/cinemas/cineworld-broughton-flintshire",
      "089",
      "Cineworld Broughton",
    ],
  },
  OdeonUK: {
    "546": ["swansea/cinemas/odeon-bridgend", "546", "ODEON Bridgend"],
    "954": ["cardiff/cinemas/odeon-cardiff", "954", "ODEON Cardiff"],
    "760": ["swansea/cinemas/odeon-llanelli", "760", "ODEON Llanelli"],
    "920": ["swansea/cinemas/odeon-swansea", "920", "ODEON Swansea"],
    "598": [
      "north-wales/cinemas/odeon-wrexham-eagles-meadow",
      "598",
      "ODEON Wrexham Eagles Meadow",
    ],
  },
};

// Share the public page between address review and programme validation. Space
// requests across both chains to respect CinemaTimes' five-second crawl delay.
let nextRequest = 0;
let lastPage: { url: string; body: string; expires: number } | undefined;
export async function getCinemaTimesPage(provider: Provider, venueId: string) {
  const site = sites[provider][venueId];
  if (!Array.isArray(site)) throw new Error("Unknown CinemaTimes venue");
  const url = `https://cinematimes.com/uk/${site[0]}/`;
  if (lastPage?.url === url && lastPage.expires > Date.now())
    return lastPage.body;
  const start = Math.max(nextRequest, Date.now());
  nextRequest = start + 5000;
  await delay(start - Date.now());
  const { status, body } = await fetchTextWithBun(url, { Accept: "text/html" });
  if (status !== 200) throw new Error(`CinemaTimes HTTP ${status}`);
  lastPage = { url, body, expires: Date.now() + 60_000 };
  return body;
}

export async function getCinemaTimesMovies(
  cinemaId: number,
  provider: Provider,
  venueId: string,
  page = getCinemaTimesPage,
  now = new Date(),
): Promise<ProviderCatalog> {
  const site = sites[provider][venueId];
  if (!Array.isArray(site) || !Number.isSafeInteger(cinemaId) || cinemaId <= 0)
    throw new Error("Invalid CinemaTimes mapping");
  const [path, prefix, heading] = site;
  const sourceUrl = `https://cinematimes.com/uk/${path}/`;
  const $ = load(await page(provider, venueId));
  if (
    $('link[rel="canonical"]').attr("href") !== sourceUrl ||
    $("h1").text().trim() !== heading
  )
    throw new Error("Wrong CinemaTimes venue");
  const from = moment.tz(now, "Europe/London").startOf("day").toDate();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings = new Map<string, ProviderCatalog["showings"][number]>();
  const checkout =
    provider === "OdeonUK"
      ? /^https:\/\/www\.odeon\.co\.uk\/ticketing\/seat-picker\/\?showtimeId=(\d+-\d+)$/
      : /^https:\/\/web\.cineworld\.co\.uk\/order\/showtimes\/(\d+-\d+)\/seats$/;
  // The JSON-LD only describes the first day. The film and time panels repeat slots.
  for (const node of $(
    '[data-sp-day] [data-view-panel="film"] a.time-button',
  )) {
    const link = $(node);
    const article = link.closest("article");
    const name = article.attr("data-title")?.trim();
    const film = article.attr("data-row")?.trim();
    const bookingUrl = link.attr("href") ?? "";
    const id = checkout.exec(bookingUrl)?.[1];
    if (!name || !film || !id?.startsWith(`${prefix}-`))
      throw new Error("Invalid CinemaTimes film or checkout");
    const day = link.closest("[data-sp-day]").attr("data-sp-day");
    const dateTime = parseLondonTime(`${day}T${link.attr("data-time")}:00`);
    if (dateTime < from) continue;
    const providerFilmId = `cinematimes:${film}`;
    const common = {
      cinemaId,
      provider,
      providerFilmId,
      sourceMetadata: { sourceUrl },
    };
    if (movies.has(film) && movies.get(film)?.name !== name)
      throw new Error("Conflicting CinemaTimes film");
    movies.set(film, { ...common, name });
    const format = link.attr("data-format");
    const label =
      link.attr("data-screen") ??
      (format && format !== "standard" ? format.toUpperCase() : undefined);
    const showing = {
      ...common,
      providerSessionId: `${venueId}:${id}`,
      movieName: name,
      dateTime,
      bookingUrl,
      showingAdditionalData: label ? [label] : [],
    };
    if (showings.has(id) && !isDeepStrictEqual(showings.get(id), showing))
      throw new Error("Conflicting CinemaTimes session");
    showings.set(id, showing);
  }
  if (![...showings.values()].some((s) => s.dateTime >= now))
    throw new Error("No upcoming CinemaTimes sessions");
  return {
    provider,
    fetchedCinemaIds: [cinemaId],
    cinemaSourceKeys: { [cinemaId]: venueId },
    completeCinemaPrograms: [],
    movies: [...movies.values()],
    showings: [...showings.values()],
  };
}
