import { load } from "cheerio";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import {
  danishMonths,
  parseCopenhagenTime,
} from "@waslaeuftin/cinema-providers/internal/providers/copenhagenTime";

const sourceUrl = "https://glamsbjergbiograf.dk/index.php?program";

export async function getGlamsbjergMovies(
  cinemaId: number,
  id: string,
): Promise<ProviderCatalog> {
  if (
    id !== "glamsbjergbiograf" ||
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0
  )
    throw new Error("Glamsbjerg: invalid cinema");
  const response = await fetch(sourceUrl, {
    signal: AbortSignal.timeout(60_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Glamsbjerg: HTTP ${response.status}`);
  const $ = load(await response.text());
  const catalog: ProviderCatalog = {
    provider: "Glamsbjerg",
    movies: [],
    showings: [],
  };
  const fetchedAt = new Date().toISOString();
  const sessions = new Map<string, string>();
  const movies = new Set<string>();
  let name = "";
  let forms = 0;
  // The legacy page uses one outer table, not one card per movie. The hidden
  // SHOW_ID is the film; the nonzero SHOW_ID assigned by each link is a session.
  $("font[size='5'], form[name^='resfrm']").each((_, element) => {
    const node = $(element);
    if (element.tagName === "font") {
      name = node.text().trim();
      return;
    }
    forms++;
    const filmId = node.find("input[name='SHOW_ID']").attr("value") ?? "";
    if (!/^[1-9]\d*$/.test(filmId) || !name || !$(`#handling-${filmId}`).length)
      throw new Error("Glamsbjerg: missing film identity");
    const dates: string[] = [];
    node.find("td.show_header").each((_, cell) => {
      const header = $(cell);
      const match = /^(\S+) (\d{4})$/.exec(header.text().trim().toLowerCase());
      const month = danishMonths.indexOf(match?.[1] ?? "") + 1;
      const span = Number(header.attr("colspan") ?? 1);
      if (
        !match ||
        !month ||
        !Number.isSafeInteger(span) ||
        span < 1 ||
        span > 100
      )
        throw new Error("Glamsbjerg: invalid calendar month");
      for (let column = 0; column < span; column++)
        dates.push(`${match[2]}-${String(month).padStart(2, "0")}`);
    });
    const days = node.find("td.show_header2");
    if (!dates.length || days.length !== dates.length)
      throw new Error("Glamsbjerg: calendar column mismatch");
    days.each((column, cell) => {
      const day = /^(\d{1,2})\s/.exec($(cell).text().trim())?.[1];
      if (!day) throw new Error("Glamsbjerg: missing calendar day");
      dates[column] += `-${day.padStart(2, "0")}`;
    });
    node.find("tr").each((_, row) => {
      const cells = $(row).children("td.show_times");
      if (!cells.length) return;
      if (cells.length !== dates.length)
        throw new Error("Glamsbjerg: session column mismatch");
      cells.each((column, cell) => {
        $(cell)
          .find("a")
          .each((_, link) => {
            const anchor = $(link);
            const sessionId =
              /(?:^|[^\w])SHOW_ID\.value\s*=\s*'([1-9]\d*)'/.exec(
                anchor.attr("onclick") ?? "",
              )?.[1];
            // Zero is the form's alternate-show sentinel, never a session.
            if (!sessionId) return;
            const time = anchor.text().trim();
            if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
              throw new Error("Glamsbjerg: invalid session time");
            const dateTime = parseCopenhagenTime(`${dates[column]}T${time}:00`);
            const signature = `${filmId}:${dateTime.toISOString()}`;
            const previous = sessions.get(sessionId);
            if (previous && previous !== signature)
              throw new Error("Glamsbjerg: conflicting session ID");
            if (previous) return;
            sessions.set(sessionId, signature);
            if (dateTime.getTime() <= Date.now()) return;
            const providerFilmId = `${id}:${filmId}`;
            const sourceMetadata = {
              sourceUrl,
              fetchedAt,
              filmId,
              timezone: "Europe/Copenhagen",
            };
            if (!movies.has(filmId)) {
              catalog.movies.push({
                cinemaId,
                provider: "Glamsbjerg",
                providerFilmId,
                name,
                sourceMetadata,
              });
              movies.add(filmId);
            }
            catalog.showings.push({
              cinemaId,
              provider: "Glamsbjerg",
              providerFilmId,
              providerSessionId: `${id}:${sessionId}`,
              movieName: name,
              dateTime,
              // Reservation needs POST state. Do not invent a checkout deep link.
              bookingUrl: sourceUrl,
              sourceMetadata: { ...sourceMetadata, sessionId },
            });
          });
      });
    });
  });
  if (!forms) throw new Error("Glamsbjerg: unrecognized programme");
  return catalog;
}
