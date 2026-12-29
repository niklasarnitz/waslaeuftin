import { load } from "cheerio";

import type { LocalScreening } from "./types";
import { programmeDate } from "./types";

const sourceUrl =
  "https://www.korinthkulturhus.dk/index.php?page=filmkalenderen";
const weekdays = [
  "søndag",
  "mandag",
  "tirsdag",
  "onsdag",
  "torsdag",
  "fredag",
  "lørdag",
];

export async function getKorinthProgramme(): Promise<LocalScreening[]> {
  const response = await fetch(sourceUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Korinth: HTTP ${response.status}`);
  const $ = load(await response.text());
  // Each column contains an independent week heading, title and list of times.
  // Poster links and opening hours elsewhere on the page are not screenings.
  $("br").replaceWith("\n");
  const rows: LocalScreening[] = [];
  for (const cell of $("td").toArray()) {
    const [week, name, ...lines] = $(cell)
      .text()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (!/^uge\s+\d/i.test(week ?? "") || !name) continue;
    for (const line of lines) {
      const match =
        /^(\p{L}+)\s+d\.\s*(\d{1,2})\/(\d{1,2})\s+kl\.\s*(\d{1,2})[:.](\d{2})$/iu.exec(
          line,
        );
      if (!match) continue;
      const date = programmeDate(Number(match[2]), Number(match[3]));
      if (weekdays[new Date(date).getUTCDay()] !== match[1]!.toLowerCase())
        throw new Error("Korinth: inconsistent programme weekday");
      rows.push({
        name,
        date,
        time: `${match[4]!.padStart(2, "0")}:${match[5]}`,
        sourceUrl,
      });
    }
  }
  return rows;
}
