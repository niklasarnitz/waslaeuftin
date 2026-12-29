import { isDeepStrictEqual } from "node:util";
import { load } from "cheerio";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  describeFailedResponse,
  fetchTextWithBun,
} from "@waslaeuftin/cinema-providers/internal/fetchText";
import { plainText } from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";
import { parseWallTime } from "@waslaeuftin/cinema-providers/internal/providers/parseWallTime";

const HOSTS = ["xinedome.de", "kino-center-nastaetten.de", "linden-theater.de"];
type JsonRecord = Record<string, unknown>;

const record = (value: unknown): JsonRecord => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Dolphin: malformed programme object");
  return value as JsonRecord;
};

const nativeId = (value: unknown): string => {
  if (
    (typeof value === "number" && Number.isSafeInteger(value) && value > 0) ||
    (typeof value === "string" && /^[1-9]\d*$/.test(value))
  )
    return String(value);
  throw new Error("Dolphin: missing or invalid native ID");
};

/** Public homepage replay data only; never execute JavaScript or enter checkout. */
export async function getDolphinMovies(
  cinemaId: number,
  host: string,
  request: typeof fetchTextWithBun = fetchTextWithBun,
): Promise<ProviderCatalog> {
  if (!Number.isSafeInteger(cinemaId) || cinemaId <= 0 || !HOSTS.includes(host))
    throw new Error("Dolphin: invalid cinema or unsupported host");
  const sourceUrl = `https://${host}/`;
  const response = await request(sourceUrl, { Accept: "text/html" });
  if (response.status !== 200)
    throw new Error(`Dolphin: ${describeFailedResponse(response)}`);
  const $ = load(response.body);
  const scripts = $("script")
    .toArray()
    .map((element) => $(element).text());
  // The replay stores each AJAX response as a JSON string inside another
  // object. Decode both JSON layers, not HTML entities or executable JS.
  const payload = (
    action: string,
    required: boolean,
  ): JsonRecord | undefined => {
    const pattern = new RegExp(
      `"${action}"\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`,
      "g",
    );
    const matches = scripts.flatMap((script) => [...script.matchAll(pattern)]);
    if (!matches.length && !required) return;
    if (matches.length !== 1)
      throw new Error(`Dolphin: missing or duplicate ${action} payload`);
    const encoded: unknown = JSON.parse(matches[0]![1]!);
    if (typeof encoded !== "string")
      throw new Error(`Dolphin: malformed ${action} payload`);
    const result = record(JSON.parse(encoded));
    if (result.success !== true)
      throw new Error(`Dolphin: unsuccessful ${action} payload`);
    return record(result.data);
  };
  const data = payload("tiquicklink_load_ajax_content", true)!;
  if (!Array.isArray(data.shows) || !data.shows.length)
    throw new Error("Dolphin: empty or malformed public programme");

  // Optional film cards contribute artwork and raw native filters, never
  // guessed identity evidence from image names, filter IDs or release labels.
  const programme = payload("tiaktuellesprogramm_load_ajax_content", false);
  const films = new Map<string, JsonRecord>();
  if (programme) {
    if (programme.home_url !== sourceUrl.slice(0, -1))
      throw new Error("Dolphin: programme belongs to another host");
    const groups = record(programme.movies);
    if (!Array.isArray(groups.All))
      throw new Error("Dolphin: malformed film cards");
    for (const value of groups.All) {
      const film = record(value);
      const id = nativeId(film.eventID);
      const previous = films.get(id);
      if (previous && !isDeepStrictEqual(previous, film))
        throw new Error(`Dolphin: conflicting native film ${id}`);
      films.set(id, film);
    }
  }
  const fetchedAt = new Date().toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings: ProviderCatalog["showings"] = [];
  const sessions = new Map<string, JsonRecord>();
  for (const value of data.shows) {
    const show = record(value);
    const showId = nativeId(show.showID);
    const film = record(show.movie);
    const filmId = nativeId(film.data);
    const name =
      typeof film.text === "string" ? plainText(film.text) : undefined;
    const date = record(show.date).data;
    const time = record(show.time).data;
    if (
      !name ||
      typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      typeof time !== "string" ||
      !/^\d{2}:\d{2}$/.test(time) ||
      (show.version != null && typeof show.version !== "string")
    )
      throw new Error(`Dolphin: invalid film or session time ${showId}`);
    const dateTime = parseWallTime(`${date}T${time}:00`, "Europe/Berlin");
    const seatingVariant =
      show.seatingVariant == null ? undefined : nativeId(show.seatingVariant);
    const previous = sessions.get(showId);
    if (previous) {
      if (!isDeepStrictEqual(previous, show))
        throw new Error(`Dolphin: conflicting duplicate session ${showId}`);
      continue;
    }
    sessions.set(showId, show);
    // Xinedome and Cinster use separate ID namespaces; venue scope also keeps
    // shared Cinster event IDs from being mistaken for global movie IDs.
    const providerFilmId = `${host}:${filmId}`;
    const movie = movies.get(providerFilmId);
    if (movie && !isDeepStrictEqual(movie.sourceMetadata?.film, film))
      throw new Error(`Dolphin: conflicting native film ${filmId}`);
    const card = films.get(filmId);
    if (!movie) {
      movies.set(providerFilmId, {
        cinemaId,
        name,
        provider: "Dolphin",
        providerFilmId,
        sourceMetadata: {
          sourceUrl,
          fetchedAt,
          host,
          eventID: film.data,
          film,
          ...(card
            ? {
                programmeFilm: Object.fromEntries(
                  Object.entries(card).filter(([key]) => key !== "shows"),
                ),
              }
            : {}),
        },
      });
    }
    const version = typeof show.version === "string" ? show.version.trim() : "";
    showings.push({
      cinemaId,
      movieName: name,
      provider: "Dolphin",
      providerFilmId,
      providerSessionId: `${host}:${showId}`,
      dateTime,
      // Verified on all three hosts' tiquicklink_script.js, then read back as
      // public /event/ pages. seatingVariant is a_id, NOT a cinema/room ID.
      // Without it, use the real programme rather than inventing a deep link.
      bookingUrl: seatingVariant
        ? `${sourceUrl}event/?showID=${showId}&eventID=${filmId}&a_id=${seatingVariant}`
        : sourceUrl,
      showingAdditionalData: [
        ...new Set(
          [
            version,
            /2D/i.test(version) ? "2D" : "",
            /3D/i.test(version) ? "3D" : "",
            /\b(?:Atmos|ATM)\b/i.test(version) ? "Dolby Atmos" : "",
            /\bOV\b/i.test(version) ? "OV" : "",
            /\bOmU(?:D)?\b/i.test(version) ? "OmU" : "",
          ].filter(Boolean),
        ),
      ],
      sourceMetadata: {
        sourceUrl,
        fetchedAt,
        host,
        timeZone: "Europe/Berlin",
        eventID: film.data,
        showID: show.showID,
        seatingVariant: show.seatingVariant,
        show,
      },
    });
  }
  // Quicklink is a partial public selection, not an authoritative inventory.
  // In particular, do not authorize withdrawal of unlisted future screenings.
  return {
    provider: "Dolphin",
    fetchedCinemaIds: [cinemaId],
    cinemaSourceKeys: { [cinemaId]: host },
    movies: [...movies.values()],
    showings,
  };
}
