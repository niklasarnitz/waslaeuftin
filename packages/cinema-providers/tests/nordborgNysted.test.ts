import {
  afterEach,
  beforeEach,
  expect,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";

import { getNordborgProgramme } from "../src/providers/danish-local/nordborg";
import { getNystedProgramme } from "../src/providers/danish-local/nysted";

const originalFetch = globalThis.fetch;
beforeEach(() => {
  setSystemTime(new Date("2026-10-12T12:00:00Z"));
});
afterEach(() => {
  setSystemTime();
  globalThis.fetch = originalFetch;
});
function mockPages(pages: Record<string, string>) {
  const replacement = (input: Parameters<typeof fetch>[0]) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (!(url in pages)) throw new Error(`Unexpected request: ${url}`);
    return Promise.resolve(new Response(pages[url]));
  };
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(replacement, { preconnect: originalFetch.preconnect }),
  );
}
const nordborg = "https://www.nordborgbio.dk/";
const eventUrl = `${nordborg}mc-events/test/`;
function nordborgPages(
  schedule: string,
  start = "20.12.2026",
  end = "30.12.2026",
  anchor = "2026-12-20",
) {
  return {
    [nordborg]: `<li>01.09.2026 – 07.09.2026<a href="/mc-events/expired/">Old film</a></li>
      <li><strong>${start} – ${end}</strong><a href="${eventUrl}">Film</a></li>`,
    [eventUrl]: `<h1 class="entry-title">Film &amp; venner</h1><span class="event-time" title="${anchor}T00:00:00"></span><div class="mc-description">${schedule}<hr><p>Onsdag d. 30. december kl. 10.00 is only plot prose</p></div>`,
  };
}

test("Nordborg uses the detail's disjoint Hexe dates, not the all-day envelope", async () => {
  const fetch = mockPages(
    nordborgPages(
      "<p><strong>Kl. 15.00</strong><br>Søndag d. 20. december</p><p>Lørdag d. 26. december - onsdag d. 30. december</p>",
    ),
  );
  const rows = await getNordborgProgramme();
  expect(rows.map((s) => s.date).sort()).toEqual([
    "2026-12-20",
    "2026-12-26",
    "2026-12-27",
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
  ]);
  expect(
    rows.every(
      (s) =>
        s.time === "15:00" &&
        s.sourceUrl === eventUrl &&
        s.name === "Film & venner",
    ),
  ).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("Nordborg honors explicit closures and extra times, without a blanket Saturday rule", async () => {
  mockPages(
    nordborgPages(
      "<p>Kl. 19.00<br>Torsdag d. 21. januar - onsdag d. 27. januar</p><p>Lukket lørdag d. 23. januar</p><p>Onsdag d. 27. januar også kl. 10.00.</p>",
      "21.01.2027",
      "27.01.2027",
      "2027-01-21",
    ),
  );
  const rows = await getNordborgProgramme();
  expect(rows).toHaveLength(7);
  expect(rows.some((s) => s.date === "2027-01-23")).toBe(false);
  expect(
    rows
      .filter((s) => s.date === "2027-01-27")
      .map((s) => s.time)
      .sort(),
  ).toEqual(["10:00", "19:00"]);
});

test("Nordborg changes time blocks, preserves listed weekend shows and rejects inconsistent dates", async () => {
  mockPages(
    nordborgPages(
      "<p>Kl. 16.00<br>Mandag d. 12. oktober til fredag d. 16. oktober</p><p>Kl. 15.00<br>Lørdag d. 17. oktober til søndag d. 18. oktober</p><p>Mandag d. 18. oktober kl. 09.00</p>",
      "12.10.2026",
      "18.10.2026",
      "2026-10-12",
    ),
  );
  const rows = await getNordborgProgramme();
  expect(rows).toHaveLength(7);
  expect(rows.filter((s) => s.time === "15:00")).toHaveLength(2);
  expect(rows.some((s) => s.time === "09:00")).toBe(false);
});

test("Nordborg does not invent daily sessions from calendar metadata alone", async () => {
  mockPages(nordborgPages("<p>Spilletid: kl. 19.00</p>"));
  expect(await getNordborgProgramme()).toEqual([]);
});

test("Nordborg rejects a run with an ambiguous closure rather than showing it as open", async () => {
  mockPages(
    nordborgPages(
      "<p>Kl. 15.30<br>Søndag d. 20. december</p><p>Lukket lørdag</p>",
    ),
  );
  expect(await getNordborgProgramme()).toEqual([]);
});

const nysted = "https://www.nystedbio.dk/nysted-bio-kommende-film/";
const rules =
  "<div class='entry-content'>Nysted Bio spiller tirsdag, onsdag og torsdag kl. 19.30 – fra september til april/maj. Første onsdag i hver måned er der ekstra-forestilling kl. 14.00.</div>";
const row = (date: string, name: string, text = "") =>
  `<div class="panel-grid"><h3 class="widget-title">${date}</h3><h3 class="widget-title">${name}</h3><p>${text}</p></div>`;
const nystedProgramme = `<div class="entry-content"><img src="/wp-content/uploads/2026/12/poster.jpg">${row("5.-7. januar", "Faderhuset (dansk)", "+ Ekstraforestilling 6/1 kl. 14:00")}${row("17. februar kl. 14", "F for får", "Onsdag d. 17. februar kl 14.00")}${row("21. februar", "A Night at the Oscars", "Bemærk filmen spilles kl. 14.00")}${row("2.-4. marts", "Kvinde ukendt", "Ekstraforestilling onsdag 3/3 kl. 14.00")}</div>`;

test("Nysted applies verified weekly/monthly rules and single-session overrides, deduplicating explicit matinees", async () => {
  mockPages({
    [nysted]: nystedProgramme,
    "https://www.nystedbio.dk/nysted-bio": rules,
  });
  const rows = await getNystedProgramme();
  expect(rows).toHaveLength(10);
  expect(
    rows
      .filter((s) => s.name === "Faderhuset (dansk)")
      .map((s) => `${s.date} ${s.time}`)
      .sort(),
  ).toEqual([
    "2027-01-05 19:30",
    "2027-01-06 14:00",
    "2027-01-06 19:30",
    "2027-01-07 19:30",
  ]);
  expect(rows.filter((s) => s.name === "F for får")).toEqual([
    { name: "F for får", date: "2027-02-17", time: "14:00", sourceUrl: nysted },
  ]);
  expect(
    rows.filter((s) => s.name === "A Night at the Oscars").map((s) => s.time),
  ).toEqual(["14:00"]);
});

test("Nysted fails closed when rules or year evidence change", async () => {
  mockPages({
    [nysted]: nystedProgramme,
    "https://www.nystedbio.dk/nysted-bio": rules.replace("19.30", "20.00"),
  });
  let error: unknown;
  try {
    await getNystedProgramme();
  } catch (caught) {
    error = caught;
  }
  expect(String(error)).toContain("timing rules changed");
  globalThis.fetch = originalFetch;
  mockPages({
    [nysted]: nystedProgramme.replace("2026/12", "2025/12"),
    "https://www.nystedbio.dk/nysted-bio": rules,
  });
  error = undefined;
  try {
    await getNystedProgramme();
  } catch (caught) {
    error = caught;
  }
  expect(String(error)).toContain("ambiguous programme year");
});
