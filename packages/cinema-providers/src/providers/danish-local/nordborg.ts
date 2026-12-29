import { load } from "cheerio";
import moment from "moment-timezone";

import type { LocalScreening } from "./types";
import { danishMonths as months } from "../copenhagenTime";

const source = "https://www.nordborgbio.dk/";
const weekdays = [
  "søndag",
  "mandag",
  "tirsdag",
  "onsdag",
  "torsdag",
  "fredag",
  "lørdag",
];
const dayPattern =
  /(søndag|mandag|tirsdag|onsdag|torsdag|fredag|lørdag)\.?\s*(?:d\.?\s*)?(\d{1,2})(?:\.\s*([a-zæøå]+)|\/(\d{1,2}))/gi;

async function page(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Nordborg: HTTP ${response.status}`);
  return load(await response.text());
}

/** Only the written detail schedule is expanded, never the all-day calendar span. */
export async function getNordborgProgramme(): Promise<LocalScreening[]> {
  const $ = await page(source);
  const links = new Map<string, { start: string; end: string }>();
  $("a[href*='/mc-events/']").each((_, element) => {
    const link = $(element);
    const url = new URL(link.attr("href") ?? "", source);
    if (url.origin !== new URL(source).origin) return;
    const dates = [
      ...link
        .closest("li")
        .text()
        .matchAll(/(\d{1,2})\.(\d{2})\.(\d{4})/g),
    ].map((m) => `${m[3]}-${m[2]}-${m[1]?.padStart(2, "0")}`);
    if (dates[0])
      links.set(url.href, { start: dates[0], end: dates[1] ?? dates[0] });
  });
  if (!links.size) throw new Error("Nordborg: programme links missing");
  const results: LocalScreening[] = [];
  const today = moment.tz("Europe/Copenhagen").format("YYYY-MM-DD");
  // Sequential requests avoid overwhelming this small volunteer-run site.
  for (const [sourceUrl, bounds] of links) {
    if (bounds.end < today) continue;
    const detail = await page(sourceUrl);
    const name = detail("h1.entry-title").text().trim();
    const anchor = detail(".event-time").attr("title")?.slice(0, 10);
    if (!name || !anchor) throw new Error("Nordborg: event detail missing");
    const year = Number(anchor.slice(0, 4));
    const sessions = new Map<string, LocalScreening>();
    const closed = new Set<string>();
    let ambiguousClosure = false;
    let time = "";
    // hr separates scheduling instructions from plot, cast and trailer prose.
    const description = detail(".mc-description").clone();
    description.find("hr").first().nextAll().remove();
    description.find("br").replaceWith("\n");
    description.find("p").each((_, element) => {
      const text = description.find(element).text().trim();
      const isClosed = /^(?:Lukket|Vises ikke)/i.test(text);
      if (
        !/^(?:Kl\.|Søndag|Mandag|Tirsdag|Onsdag|Torsdag|Fredag|Lørdag|Kun |Specialforestilling|Vises (?:ikke|også)|Lukket)/i.test(
          text,
        )
      )
        return;
      const clock = /kl\.?\s*(\d{1,2})(?:[.:]?(\d{2}))?\b/i.exec(text);
      const explicitTime = clock
        ? `${clock[1]?.padStart(2, "0")}:${clock[2] ?? "00"}`
        : "";
      if (explicitTime && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(explicitTime))
        return;
      if (/^Kl\./i.test(text)) time = explicitTime;
      const dates: string[] = [];
      for (const m of text.matchAll(dayPattern)) {
        const month = m[4]
          ? Number(m[4])
          : months.indexOf((m[3] ?? "").toLowerCase()) + 1;
        const candidates = [year - 1, year, year + 1].map(
          (y) => new Date(Date.UTC(y, month - 1, Number(m[2]))),
        );
        const date = candidates.find(
          (d) =>
            month > 0 &&
            d.getUTCMonth() === month - 1 &&
            d.getUTCDay() === weekdays.indexOf((m[1] ?? "").toLowerCase()) &&
            d.toISOString().slice(0, 10) >= bounds.start &&
            d.toISOString().slice(0, 10) <= bounds.end,
        );
        if (!date) {
          if (isClosed) ambiguousClosure = true;
          return; // Inconsistent weekday/date or outside the advertised run.
        }
        dates.push(date.toISOString().slice(0, 10));
      }
      if (!dates.length) {
        if (isClosed) ambiguousClosure = true;
        return;
      }
      if (dates.length === 2 && /\s(?:-|–|til)\s/.test(text)) {
        const start = new Date(`${dates[0]}T00:00:00Z`);
        const end = dates[1] ?? "";
        for (let i = 1; i < 62; i++) {
          const next = new Date(start.getTime() + i * 86_400_000)
            .toISOString()
            .slice(0, 10);
          if (next >= end) break;
          dates.push(next);
        }
      }
      for (const date of dates) {
        if (isClosed) closed.add(date);
        else if (explicitTime || time) {
          const session = { name, date, time: explicitTime || time, sourceUrl };
          sessions.set(`${date}:${session.time}`, session);
        }
      }
    });
    if (!ambiguousClosure)
      results.push(
        ...[...sessions.values()].filter((s) => !closed.has(s.date)),
      );
  }
  return results;
}
