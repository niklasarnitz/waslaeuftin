import { load } from "cheerio";

import type { LocalScreening } from "./types";

const sourceUrl = "https://lonstrupcafe-bio.dk/program";

// The cinema publishes only poster images. Transcribed from programme pages
// 2–5 on 2026-12-28. Review the replacement images before updating their ETags.
const pages = [
  "fae39-1a2a7a19410",
  "d59b9-1a2a7a1f5b8",
  "9b2d4-1a2a7a72da8",
  "dbf64-1a2a7a77bc8",
];
const winter2027 = [
  ["Wicker", "01", "19:30", [6, 7, 8, 10, 13, 14, 15, 17]],
  ["Fjord", "01", "19:30", [20, 21, 22, 24, 27, 28, 29, 31]],
  ["Faderhuset", "02", "19:30", [3, 4, 5, 7, 10, 11, 12, 14]],
  ["Markens Grøde", "02", "19:30", [17, 18, 19, 21, 24, 25, 26, 28]],
  ["Kvinde ukendt", "03", "19:30", [3, 4, 5, 7, 10, 11, 12, 14]],
  ["Wicker", "01", "10:15", [14]],
  ["Faderhuset", "02", "10:15", [11]],
  ["Kvinde ukendt", "03", "10:15", [11]],
  ["Iolanta fra Wien 2025", "01", "13:30", [24]],
  ["Cyrano de Bergerac fra Valencia 2007", "02", "13:30", [21]],
  ["La Gioconda fra Arena di Verona 2005", "03", "13:30", [14]],
] as const;

export async function getLonstrupProgramme(): Promise<LocalScreening[]> {
  const response = await fetch(sourceUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Lønstrup: HTTP ${response.status}`);
  const $ = load(await response.text());
  const images = $("img.swiper-lazy")
    .toArray()
    .map((node) =>
      new URL($(node).attr("src") ?? "", sourceUrl).searchParams.get("etag"),
    );
  if (
    !/vinter-forår 2027/i.test($("h3").text()) ||
    !pages.every((tag) => images.includes(`W/"${tag}"`))
  )
    throw new Error(
      "Lønstrup: review updated image programme before importing",
    );
  return winter2027.flatMap(([name, month, time, days]) =>
    days.map((day) => ({
      name,
      date: `2027-${month}-${String(day).padStart(2, "0")}`,
      time,
      sourceUrl,
    })),
  );
}
