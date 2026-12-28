import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";

import { parseCopenhagenTime } from "../copenhagenTime";
import { getFanoProgramme } from "./fano";
import { getKorinthProgramme } from "./korinth";
import { getLonstrupProgramme } from "./lonstrup";
import { getNordborgProgramme } from "./nordborg";
import { getNystedProgramme } from "./nysted";
import { getOrstedProgramme } from "./orsted";
import { getSvanekeProgramme } from "./svaneke";

const programmes = new Map([
  ["fano", getFanoProgramme],
  ["korinth", getKorinthProgramme],
  ["lonstrup", getLonstrupProgramme],
  ["nordborg", getNordborgProgramme],
  ["nysted", getNystedProgramme],
  ["orsted", getOrstedProgramme],
  ["svaneke", getSvanekeProgramme],
]);

export async function getDanishLocalMovies(
  cinemaId: number,
  id: string,
): Promise<ProviderCatalog> {
  const read = programmes.get(id);
  if (!read || !Number.isSafeInteger(cinemaId) || cinemaId <= 0)
    throw new Error("DanishLocal: invalid cinema");
  const rows = await read();
  if (!rows.length) throw new Error(`${id}: empty programme`);
  const provider = "DanishLocal";
  const fetchedAt = new Date().toISOString();
  // Local listings can be partial. Never withdraw existing sessions from them.
  const catalog: ProviderCatalog = {
    provider,
    fetchedCinemaIds: [cinemaId],
    movies: [],
    showings: [],
  };
  const films = new Map<string, string>();
  const sessions = new Map<string, string>();
  for (const { name, date, time, sourceUrl, filmId, sessionId } of rows) {
    const dateTime = parseCopenhagenTime(`${date}T${time}:00`);
    if (dateTime.getTime() <= Date.now()) continue;
    const providerFilmId = `${id}:${filmId ?? name}`;
    const slot = `${providerFilmId}:${date}T${time}`;
    const providerSessionId = sessionId ? `${id}:${sessionId}` : slot;
    const sourceMetadata = {
      sourceUrl,
      fetchedAt,
      timezone: "Europe/Copenhagen",
    };
    const common = { cinemaId, provider, providerFilmId, sourceMetadata };
    if (films.has(providerFilmId) && films.get(providerFilmId) !== name)
      throw new Error(`${id}: conflicting film ID`);
    if (!films.has(providerFilmId)) {
      films.set(providerFilmId, name);
      catalog.movies.push({ ...common, name });
    }
    if (sessions.has(providerSessionId)) {
      if (sessions.get(providerSessionId) !== slot)
        throw new Error(`${id}: conflicting session ID`);
      continue;
    }
    sessions.set(providerSessionId, slot);
    catalog.showings.push({
      ...common,
      providerSessionId,
      movieName: name,
      dateTime,
      bookingUrl: null,
    });
  }
  return catalog;
}
