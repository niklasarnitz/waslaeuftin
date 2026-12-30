import { z } from "zod";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  describeFailedResponse,
  fetchText,
} from "@waslaeuftin/cinema-providers/internal/fetchText";
import { httpsMedia } from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";

const PROVIDER = "Cineamo";
const ORIGIN = "https://api.cineamo.com";
const flag = z.boolean().nullish();

const Page = z.object({
  _total_items: z.number().int().nonnegative(),
  _page_count: z.number().int().nonnegative(),
  _embedded: z.object({
    showings: z.array(
      z.object({
        id: z.number().int().positive(),
        cinemaId: z.number().int().positive(),
        cinemaRoomId: z.number().int().nullish(),
        name: z.string(),
        startDatetime: z.iso.datetime(),
        state: z.string(),
        // The TMDB ID plus "m" for a film. Empty for unknown films and events.
        cineamoMovieId: z.string().nullish(),
        language: z.string().nullish(),
        isOriginalLanguage: flag,
        isSubtitled: flag,
        subtitledLanguage: z.string().nullish(),
        subtitledLanguages: z.array(z.string()).nullish(),
        isThreeDimensional: flag,
        isImax: flag,
        isDolbyAtmos: flag,
        isDolbyCinema: flag,
        is4DX: flag,
        isScreenX: flag,
        isHFR: flag,
        isPremiere: flag,
        isPreview: flag,
        bookingUrlExternal: z.string().nullish(),
        onlineTicketUrl: z.string().nullish(),
      }),
    ),
  }),
});
type Row = z.infer<typeof Page>["_embedded"]["showings"][number];

const labels = (row: Row) => {
  const subtitles = row.subtitledLanguage ?? row.subtitledLanguages?.[0];
  return [
    row.isOriginalLanguage && row.isSubtitled && subtitles === "deu" && "OmU",
    row.isOriginalLanguage && row.isSubtitled && subtitles === "eng" && "OmeU",
    // German originals carry the flag at some cinemas; OV would mislead there.
    row.isOriginalLanguage &&
      !row.isSubtitled &&
      row.language !== "deu" &&
      "OV",
    row.isThreeDimensional && "3D",
    row.isImax && "IMAX",
    row.isDolbyAtmos && "Dolby Atmos",
    row.isDolbyCinema && "Dolby Cinema",
    row.is4DX && "4DX",
    row.isScreenX && "ScreenX",
    row.isHFR && "HFR",
    row.isPremiere && "Premiere",
    row.isPreview && "Preview",
  ].filter((label): label is string => !!label);
};

/** The API lists every future showing of a venue, films and other events alike. */
export const getCineamoMovies = async (
  cinemaId: number,
  venueId: string,
  request: typeof fetchText = fetchText,
): Promise<ProviderCatalog> => {
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    !/^[1-9]\d{0,8}$/.test(venueId)
  )
    throw new Error("Cineamo: invalid cinema configuration");
  const rows = new Map<number, Row>();
  let total = 0;
  for (let page = 1, pages = 1; page <= pages; page++) {
    const response = await request(
      `${ORIGIN}/showings?cinemaId=${venueId}&per_page=100&page=${page}`,
      { Accept: "application/json" },
    );
    if (response.status !== 200)
      throw new Error(`Cineamo: ${describeFailedResponse(response)}`);
    const data = Page.parse(JSON.parse(response.body));
    if (data._page_count > 100) throw new Error("Cineamo: too many pages");
    pages = data._page_count;
    total = data._total_items;
    for (const row of data._embedded.showings) {
      if (String(row.cinemaId) !== venueId)
        throw new Error("Cineamo: showing belongs to another cinema");
      rows.set(row.id, row);
    }
  }
  // A showing that starts or changes meanwhile shifts the pages. Never treat
  // the shortened list as the complete programme.
  if (rows.size !== total)
    throw new Error("Cineamo: programme changed while reading");

  const fetchedAt = new Date().toISOString();
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const showings: ProviderCatalog["showings"] = [];
  for (const row of rows.values()) {
    // The planetarium in Berlin wraps every film title in its own labels.
    const name = row.name
      .trim()
      .replace(/^Kino: (?:Kinderfilm des Monats: )?/, "")
      .replace(/ \| Zeiss-Grossplanetarium$/, "");
    const tmdbId = /^([1-9]\d*)m$/.exec(row.cineamoMovieId ?? "")?.[1];
    // Entries without a film are concerts, courses or "geschlossen" notes.
    // Sneak previews never name their film.
    if (!name || (!tmdbId && !/\bsneak\b/i.test(name))) continue;
    if (row.state !== "scheduled") continue;
    const film = {
      cinemaId,
      provider: PROVIDER,
      // One film can appear under several titles, such as "Film" and "Film OmU".
      providerFilmId: `${row.cineamoMovieId ?? "sneak"}:${name}`,
      ...(tmdbId ? { evidence: { tmdbId: Number(tmdbId) } } : {}),
    };
    movies.set(film.providerFilmId, {
      ...film,
      name,
      sourceMetadata: { venueId, fetchedAt },
    });
    showings.push({
      ...film,
      movieName: name,
      providerSessionId: String(row.id),
      dateTime: new Date(row.startDatetime),
      bookingUrl:
        httpsMedia(row.bookingUrlExternal, ORIGIN) ??
        httpsMedia(row.onlineTicketUrl, ORIGIN) ??
        null,
      showingAdditionalData: labels(row),
      sourceMetadata: {
        venueId,
        roomId: row.cinemaRoomId ?? null,
        language: row.language ?? null,
        fetchedAt,
      },
    });
  }
  if (!showings.length) throw new Error("Cineamo: no film programme");
  return { provider: PROVIDER, movies: [...movies.values()], showings };
};
