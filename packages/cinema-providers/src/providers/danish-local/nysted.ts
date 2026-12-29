import { load } from "cheerio";

import type { LocalScreening } from "./types";
import { danishMonths as months } from "../copenhagenTime";

const sourceUrl = "https://www.nystedbio.dk/nysted-bio-kommende-film/";

async function page(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Nysted: HTTP ${response.status}`);
  return load(await response.text());
}

export async function getNystedProgramme(): Promise<LocalScreening[]> {
  const [$, info] = await Promise.all([
    page(sourceUrl),
    page("https://www.nystedbio.dk/nysted-bio"),
  ]);
  const rules = info(".entry-content").text().replace(/\s+/g, " ");
  if (
    !rules.includes("tirsdag, onsdag og torsdag kl. 19.30") ||
    !rules.includes(
      "Første onsdag i hver måned er der ekstra-forestilling kl. 14.00",
    )
  )
    throw new Error("Nysted: timing rules changed");
  // This yearless programme's newest poster upload anchors its season. Require
  // an independent written weekday/date cross-check; never roll it with today.
  const uploads = $(".entry-content img")
    .map(
      (_, image) =>
        /\/uploads\/(\d{4})\/(\d{2})\//.exec($(image).attr("src") ?? "")?.[0] ??
        "",
    )
    .get()
    .filter(Boolean)
    .sort();
  const latest = uploads.at(-1)?.match(/(\d{4})\/(\d{2})/);
  if (!latest) throw new Error("Nysted: season anchor missing");
  const yearFor = (month: number) =>
    Number(latest[1]) + (month < Number(latest[2]) ? 1 : 0);
  const confirmation = /Onsdag d\. (\d{1,2})\. ([a-zæøå]+) kl/i.exec(
    $(".entry-content").text(),
  );
  const confirmedMonth =
    months.indexOf((confirmation?.[2] ?? "").toLowerCase()) + 1;
  if (
    !confirmation ||
    !confirmedMonth ||
    new Date(
      Date.UTC(
        yearFor(confirmedMonth),
        confirmedMonth - 1,
        Number(confirmation[1]),
      ),
    ).getUTCDay() !== 3
  )
    throw new Error("Nysted: ambiguous programme year");
  const result = new Map<string, LocalScreening>();
  $(".entry-content .panel-grid").each((_, row) => {
    const headings = $(row).find("h3.widget-title");
    const heading = headings.first().text().trim();
    const name = headings.eq(1).text().trim();
    const match =
      /^(\d{1,2})\.(?:\s*[-–]\s*(\d{1,2})\.)?\s*([a-zæøå]+)(?:\s+kl\.?\s*(\d{1,2})(?:[.:](\d{2}))?)?$/i.exec(
        heading,
      );
    if (!match || !name) return;
    const month = months.indexOf((match[3] ?? "").toLowerCase()) + 1;
    const year = yearFor(month);
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (!month || last < first || last - first > 7) return;
    const text = $(row).text().replace(/\s+/g, " ");
    const special = /Bemærk filmen spilles kl\.\s*(\d{1,2})[.:](\d{2})/i.exec(
      text,
    );
    const explicitTime = match[4]
      ? `${match[4].padStart(2, "0")}:${match[5] ?? "00"}`
      : special
        ? `${special[1]}:${special[2]}`
        : "";
    const add = (day: number, time: string) => {
      const date = new Date(Date.UTC(year, month - 1, day));
      if (
        date.getUTCMonth() !== month - 1 ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
      )
        return;
      const session = {
        name,
        date: date.toISOString().slice(0, 10),
        time,
        sourceUrl,
      };
      result.set(`${name}:${session.date}:${time}`, session);
    };
    for (let day = first; day <= last; day++) {
      const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      if (explicitTime) add(day, explicitTime);
      else if (weekday >= 2 && weekday <= 4) {
        add(day, "19:30");
        if (weekday === 3 && day <= 7) add(day, "14:00");
      }
    }
    for (const extra of text.matchAll(
      /Ekstraforestilling\s+(?:onsdag\s+)?(\d{1,2})\/(\d{1,2})\s+kl\.\s*(\d{1,2})(?:[.:](\d{2}))?/gi,
    )) {
      const day = Number(extra[1]);
      if (Number(extra[2]) === month && day >= first && day <= last)
        add(day, `${extra[3]?.padStart(2, "0")}:${extra[4] ?? "00"}`);
    }
  });
  if (!result.size) throw new Error("Nysted: programme missing");
  return [...result.values()];
}
