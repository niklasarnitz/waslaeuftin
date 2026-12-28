import { load } from "cheerio";

import type { LocalScreening } from "./types";
import { programmeDate } from "./types";

const SOURCE = "https://www.fanoebiograf.com/";

/** The Wix page publishes individual dates, including explicit no-show days. */
export async function getFanoProgramme(): Promise<LocalScreening[]> {
  const response = await fetch(SOURCE, {
    signal: AbortSignal.timeout(30_000),
    headers: { Accept: "text/html" },
  });
  if (!response.ok) throw new Error(`Fanø: programme HTTP ${response.status}`);
  const $ = load(await response.text());
  const screenings: LocalScreening[] = [];
  let cards = 0;
  $("[data-testid='mesh-container-content']").each((_, node) => {
    const card = $(node);
    // Only the innermost mesh containing a single title is a film card.
    if (card.find("[data-testid='mesh-container-content']").find("h2").length)
      return;
    const titles = card.find("h2");
    if (titles.length !== 1) return;
    const name = titles.text().replace(/\s+/g, " ").trim();
    if (!name) throw new Error("Fanø: missing film title");
    cards++;
    card.find("p").each((_, paragraph) => {
      const copy = $(paragraph).clone();
      copy.find("br").replaceWith("\n");
      for (const line of copy.text().split(/\n/)) {
        const text = line.replace(/[\u200b\u00a0]/g, " ").trim();
        if (/ingen visning|aflyst/i.test(text)) continue;
        const match =
          /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\s*[-–]\s*kl\.?\s*(\d{1,2})[.:](\d{2})\s*$/i.exec(
            text,
          );
        if (!match) {
          if (/^\d{1,2}\//.test(text) && /kl\./i.test(text))
            throw new Error("Fanø: unrecognized screening line");
          continue;
        }
        const [, dayText, monthText, year, hourText, minuteText] = match;
        const day = Number(dayText);
        const month = Number(monthText);
        const date = year
          ? `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
          : programmeDate(day, month);
        const calendar = new Date(`${date}T12:00:00Z`);
        const hour = Number(hourText);
        const minute = Number(minuteText);
        if (
          !Number.isFinite(calendar.getTime()) ||
          calendar.toISOString().slice(0, 10) !== date ||
          hour > 23 ||
          minute > 59
        )
          throw new Error("Fanø: invalid screening date or time");
        screenings.push({
          name,
          date,
          time: `${String(hour).padStart(2, "0")}:${minuteText}`,
          sourceUrl: SOURCE,
        });
      }
    });
  });
  if (!cards) throw new Error("Fanø: unrecognized programme");
  return screenings;
}
