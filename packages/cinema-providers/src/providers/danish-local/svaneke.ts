import { load } from "cheerio";

import type { LocalScreening } from "./types";

// Svaneke's own site links Kultunaut; this is its venue, not a ticket feed.
const programmeUrl = "https://www.kultunaut.dk/perl/sted/type-nynaut/nr-201428";
const months = [
  "jan",
  "feb",
  "mar",
  "apr",
  "maj",
  "jun",
  "jul",
  "aug",
  "sep",
  "okt",
  "nov",
  "dec",
];

export async function getSvanekeProgramme(): Promise<LocalScreening[]> {
  const response = await fetch(programmeUrl, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Svaneke: HTTP ${response.status}`);
  // Kultunaut serves Latin-1, including when Content-Type omits the charset.
  const html = new TextDecoder("iso-8859-1").decode(
    await response.arrayBuffer(),
  );
  const $ = load(html);
  const list = $("#layout-arrlist.sted_arrlist");
  if (!list.length || !$("h2.related_sted").text().includes("Svaneke Bio"))
    throw new Error("Svaneke: unexpected venue programme");

  const screenings: LocalScreening[] = [];
  const seen = new Set<string>();
  list.find(".product[data-arrnr]").each((_, element) => {
    const event = $(element);
    const name = event.find("h3").text().replace(/\s+/g, " ").trim();
    // A venue can also host lectures. Require an actual film poster, and
    // exclude explicitly labelled non-screenings even if they reuse one.
    const poster = event.find(".kult-image img").attr("src") ?? "";
    const filmId = /\/images\/film\/(\d+)\//.exec(poster)?.[1];
    const genre = event.find(".genre_cat").text();
    if (
      !filmId ||
      /foredrag|koncert|teater|aflyst|cancelled/i.test(`${genre} ${name}`)
    )
      return;
    const sessionId = event.attr("data-arrnr") ?? "";
    const timeText = event.find("time").text().replace(/\s+/g, " ").trim();
    // Never infer the year from a rolling homepage or archived film page.
    const match =
      /^\S+\.? (\d{1,2})\. ([a-z]+)\. (\d{4}) kl\. (\d{1,2}):(\d{2}), Svaneke Bio$/i.exec(
        timeText,
      );
    if (!name || !/^\d+$/.test(sessionId) || !match) return;
    const [, day, monthName, year, hour, minute] = match;
    const month = months.indexOf((monthName ?? "").toLowerCase()) + 1;
    const date = `${year}-${String(month).padStart(2, "0")}-${day?.padStart(2, "0")}`;
    const time = `${hour?.padStart(2, "0")}:${minute}`;
    const parsed = new Date(`${date}T${time}:00Z`);
    if (
      !month ||
      Number(hour) > 23 ||
      Number(minute) > 59 ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== date ||
      seen.has(sessionId)
    )
      return;
    seen.add(sessionId);
    screenings.push({
      name,
      date,
      time,
      filmId,
      sessionId,
      // Door sales only: the public event page is not a booking link.
      sourceUrl: `https://www.kultunaut.dk/perl/arrmore/type-nynaut?ArrNr=${sessionId}`,
    });
  });
  return screenings;
}
