import { load } from "cheerio";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { fetchText } from "@waslaeuftin/cinema-providers/internal/fetchText";
import { movieFallback } from "@waslaeuftin/cinema-providers/internal/providers/nativeMetadata";
import { parseWallTime } from "@waslaeuftin/cinema-providers/internal/providers/parseWallTime";

const provider = "2Tickets";
const origin = "https://www.2tickets.it";

export async function get2TicketsMovies(
  cinemaId: number,
  mapping: string,
  request = fetchText,
): Promise<ProviderCatalog> {
  if (
    !Number.isSafeInteger(cinemaId) ||
    cinemaId <= 0 ||
    !/^[1-9]\d{0,9}$/.test(mapping)
  )
    throw new Error("2Tickets: invalid venue");
  const sourceUrl = `${origin}/Biglietto/Esercizio/Titoli/${mapping}`;
  const page = await request(sourceUrl, { Accept: "text/html" });
  if (page.status !== 200)
    throw new Error(`2Tickets: venue HTTP ${page.status}`);
  const $ = load(page.body);
  const movies = new Map<string, ProviderCatalog["movies"][number]>();
  const sessions = new Map<string, ProviderCatalog["showings"][number]>();
  const fetchedAt = new Date().toISOString();
  for (const element of $(".titolo-card").toArray()) {
    const card = $(element);
    if (card.find(".meta-line span").first().text().trim() !== "CINEMA")
      continue;
    const href = card.find("a.btn-fasticket").attr("href") ?? "";
    const match =
      /^\/Biglietto\/Acquisto\/Checkout\/([1-9]\d*)\/(\d+)\?settore=C$/.exec(
        href,
      );
    const name = card.find(".titolo-title").text().trim();
    if (match?.[2] !== mapping || !name)
      throw new Error("2Tickets: invalid cinema card");
    const filmId = match[1]!;
    const providerFilmId = `${mapping}:${filmId}`;
    const previous = movies.get(providerFilmId);
    if (previous) {
      if (previous.name !== name)
        throw new Error("2Tickets: conflicting title");
      continue;
    }
    // The public time picker contains the performance data. Never submit a
    // form, choose a seat or execute the checkout scripts.
    const bookingUrl = origin + href;
    const response = await request(bookingUrl, { Accept: "text/html" });
    if (response.status !== 200)
      throw new Error(`2Tickets: times HTTP ${response.status}`);
    const config =
      /const CONFIG\s*=\s*\{\s*idTitolo:\s*(\d+),\s*idEsercizio:\s*(\d+),/.exec(
        response.body,
      );
    if (
      config?.[1] !== filmId ||
      config[2] !== mapping ||
      !/tipoSettore:\s*"C"/.test(response.body)
    )
      throw new Error("2Tickets: mismatched programme");
    const runtimeMinutes = Number(
      /(\d+)\s*min/.exec(card.find(".meta-line").text())?.[1],
    );
    const evidence =
      runtimeMinutes > 0 && runtimeMinutes <= 1500
        ? { runtimeMinutes }
        : undefined;
    const metadata = { sourceUrl, fetchedAt, mapping, filmId };
    const slots = response.body.split("orariServer.push(").slice(1);
    // A film can remain on the venue page after its last performance.
    if (!slots.length && /var orariServer\s*=\s*\[\];/.test(response.body))
      continue;
    if (!slots.length) throw new Error("2Tickets: missing times");
    for (const slot of slots) {
      const fields =
        /^\s*\{\s*idEvento:\s*([1-9]\d*),\s*idEventoEse:\s*\d+,\s*data:\s*'(\d{4}-\d\d-\d\d)',\s*ora:\s*'(\d\d:\d\d)',\s*sala:\s*("(?:[^"\\]|\\.)*")\s*,/.exec(
          slot,
        );
      if (!fields) throw new Error("2Tickets: invalid performance");
      const [, eventId, day, time, room] = fields;
      const dateTime = parseWallTime(`${day}T${time}:00`, "Europe/Rome");
      const providerSessionId = `${mapping}:${eventId}`;
      const attributes = [JSON.parse(room!) as string];
      const flags = slot.split("});", 1)[0] ?? "";
      if (/is3D:\s*true/.test(flags)) attributes.push("3D");
      if (/isVO:\s*true/.test(flags)) attributes.push("VO");
      if (/isAtmos:\s*true/.test(flags)) attributes.push("Atmos");
      const showing = {
        cinemaId,
        provider,
        providerFilmId,
        providerSessionId,
        movieName: name,
        dateTime,
        bookingUrl,
        evidence,
        showingAdditionalData: attributes.filter(Boolean),
        sourceMetadata: { ...metadata, eventId, timezone: "Europe/Rome" },
      };
      const old = sessions.get(providerSessionId);
      if (old && JSON.stringify(old) !== JSON.stringify(showing))
        throw new Error("2Tickets: conflicting performance");
      sessions.set(providerSessionId, showing);
    }
    movies.set(providerFilmId, {
      cinemaId,
      provider,
      providerFilmId,
      name,
      evidence,
      sourceMetadata: {
        ...metadata,
        fallback: movieFallback(
          { posterUrl: card.find(".titolo-poster img").attr("src") },
          sourceUrl,
        ),
      },
    });
  }
  if (!sessions.size) throw new Error("2Tickets: no cinema programme");
  return {
    provider,
    movies: [...movies.values()],
    showings: [...sessions.values()],
  };
}
