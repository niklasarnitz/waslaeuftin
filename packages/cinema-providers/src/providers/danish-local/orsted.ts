import { load } from "cheerio";

import type { LocalScreening } from "./types";
import { danishMonths as MONTHS } from "../copenhagenTime";
import { programmeDate } from "./types";

const SOURCE = "https://orstedbiograf.dk/kommende-film-2-2/";

/** WordPress repeats block IDs; associate each week with its visible title. */
export async function getOrstedProgramme(): Promise<LocalScreening[]> {
  const response = await fetch(SOURCE, {
    signal: AbortSignal.timeout(30_000),
    headers: { Accept: "text/html" },
  });
  if (!response.ok)
    throw new Error(`Ørsted: programme HTTP ${response.status}`);
  const $ = load(await response.text());
  const screenings: LocalScreening[] = [];
  let name = "";
  let awaitingTitle = false;
  let programmes = 0;
  $(".entry-content > p").each((_, paragraph) => {
    const copy = $(paragraph).clone();
    copy.find("br").replaceWith("\n");
    const text = copy
      .text()
      .replace(/[\u200b\u00a0]/g, " ")
      .trim();
    if (/^Uge\s+\d+/i.test(text)) {
      name = "";
      awaitingTitle = true;
      return;
    }
    if (!text) return;
    if (awaitingTitle) {
      if (/^(?:Instruktør|Spilletidspunkter):/i.test(text))
        throw new Error("Ørsted: missing film title");
      name = text.replace(/\s+/g, " ");
      awaitingTitle = false;
      return;
    }
    if (!/^Spilletidspunkter:/i.test(text)) return;
    if (!name) throw new Error("Ørsted: screening without film title");
    programmes++;
    for (const line of text.replace(/^Spilletidspunkter:/i, "").split(/\n/)) {
      const value = line.trim();
      if (!value || /ingen visning|aflyst/i.test(value)) continue;
      const match =
        /^(?:mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag)\s+den\s+(\d{1,2})\.?\s+([a-zæøå]+)(?:\s+(\d{4}))?\s*:\s*kl\.?\s*(\d{1,2})[.:](\d{2})\s*$/i.exec(
          value,
        );
      if (!match) throw new Error("Ørsted: unrecognized screening line");
      const [, dayText, monthText, year, hourText, minuteText] = match;
      const month = MONTHS.indexOf((monthText ?? "").toLowerCase()) + 1;
      const day = Number(dayText);
      if (!month) throw new Error("Ørsted: invalid screening month");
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
        throw new Error("Ørsted: invalid screening date or time");
      screenings.push({
        name,
        date,
        time: `${String(hour).padStart(2, "0")}:${minuteText}`,
        sourceUrl: SOURCE,
      });
    }
  });
  if (!programmes) throw new Error("Ørsted: unrecognized programme");
  return screenings;
}
