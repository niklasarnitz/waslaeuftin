/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";

import { getFanoProgramme } from "../src/providers/danish-local/fano";
import { getOrstedProgramme } from "../src/providers/danish-local/orsted";

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
afterEach(() => {
  fetchSpy?.mockRestore();
  setSystemTime();
});

function serve(html: string, status = 200) {
  setSystemTime(new Date("2026-12-28T12:00:00Z"));
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(new Response(html, { status })),
  );
}

// Reduced from the public venue HTML fetched on 28 December 2026.
const fanoCard = (name: string, lines: string) =>
  `<div data-testid="mesh-container-content"><div><h2>${name}</h2></div><div>${lines}</div></div>`;
const orstedWeek = (name: string, lines: string, week = 1) =>
  `<p><strong>Uge ${week}</strong></p><p></p><p id="repeated-title">${name}</p>
  <figure><a href="/wp-content/uploads/2026/12/poster.jpeg">Poster</a></figure>
  <p><strong>Instruktør:</strong> Somebody</p>
  <p id="repeated-showtimes"><strong>Spilletidspunkter:</strong><br>${lines}</p>`;

test("Fanø scopes Wix cards, preserves past dates and crosses New Year without inventing excluded shows", async () => {
  serve(
    `<div data-testid="mesh-container-content">${fanoCard("FADERHUSET", "<p>19/12 - Kl. 14.00</p><p>28/12 - Kl. 19.30</p>")}${fanoCard("GULE &amp; BREVE", "<p>30/12 - Kl. 19.30<br>31/12 - Ingen visning<br>1/1 - Kl. 19.30</p><p>2/1 - Aflyst - Kl. 19.30</p><p>Billetter: 150 kr.</p>")}</div>`,
  );
  expect(await getFanoProgramme()).toEqual([
    {
      name: "FADERHUSET",
      date: "2026-12-19",
      time: "14:00",
      sourceUrl: "https://www.fanoebiograf.com/",
    },
    {
      name: "FADERHUSET",
      date: "2026-12-28",
      time: "19:30",
      sourceUrl: "https://www.fanoebiograf.com/",
    },
    {
      name: "GULE & BREVE",
      date: "2026-12-30",
      time: "19:30",
      sourceUrl: "https://www.fanoebiograf.com/",
    },
    {
      name: "GULE & BREVE",
      date: "2027-01-01",
      time: "19:30",
      sourceUrl: "https://www.fanoebiograf.com/",
    },
  ]);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy?.mock.calls[0]?.[0]).toBe("https://www.fanoebiograf.com/");
  expect(fetchSpy?.mock.calls[0]?.[1]?.method).toBeUndefined();
});

test("Ørsted associates repeated WordPress IDs with each week, including missing day punctuation", async () => {
  serve(
    `<main class="entry-content">${orstedWeek("Wild Horse Nine", "Søndag den 27. December: kl. 19.30<br>Onsdag den 30. December: kl. 19.30", 52)}${orstedWeek("Faderhuset", "Onsdag den 6. Januar: kl. 19.30<br>Søndag den 10 Januar: kl. 19.00<br>Mandag den 11. Januar: Ingen visning<br>Tirsdag den 12. Januar: AFLYST kl. 19.30")}</main>`,
  );
  expect(await getOrstedProgramme()).toEqual([
    {
      name: "Wild Horse Nine",
      date: "2026-12-27",
      time: "19:30",
      sourceUrl: "https://orstedbiograf.dk/kommende-film-2-2/",
    },
    {
      name: "Wild Horse Nine",
      date: "2026-12-30",
      time: "19:30",
      sourceUrl: "https://orstedbiograf.dk/kommende-film-2-2/",
    },
    {
      name: "Faderhuset",
      date: "2027-01-06",
      time: "19:30",
      sourceUrl: "https://orstedbiograf.dk/kommende-film-2-2/",
    },
    {
      name: "Faderhuset",
      date: "2027-01-10",
      time: "19:00",
      sourceUrl: "https://orstedbiograf.dk/kommende-film-2-2/",
    },
  ]);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy?.mock.calls[0]?.[0]).toBe(
    "https://orstedbiograf.dk/kommende-film-2-2/",
  );
  expect(fetchSpy?.mock.calls[0]?.[1]?.method).toBeUndefined();
});

test("explicit stale years are retained, not promoted to the present programme", async () => {
  serve(fanoCard("Old film", "<p>29/12/2024 - Kl. 19.30</p>"));
  expect((await getFanoProgramme())[0]?.date).toBe("2024-12-29");
  fetchSpy?.mockRestore();
  serve(
    `<div class="entry-content">${orstedWeek("Old film", "Søndag den 29. December 2024: kl. 19.30")}</div>`,
  );
  expect((await getOrstedProgramme())[0]?.date).toBe("2024-12-29");
});

test("yearless December stays in the previous year in early January", async () => {
  serve(
    fanoCard("Holiday film", "<p>29/12 - Kl. 19.30</p><p>2/1 - Kl. 14.00</p>"),
  );
  setSystemTime(new Date("2027-01-02T12:00:00Z"));
  expect((await getFanoProgramme()).map((show) => show.date)).toEqual([
    "2026-12-29",
    "2027-01-02",
  ]);
});

test("invalid dates, times and unrecognized programme shapes fail closed", async () => {
  for (const [provider, body] of [
    [getFanoProgramme, fanoCard("Film", "<p>30/2/2027 - Kl. 19.30</p>")],
    [getFanoProgramme, fanoCard("Film", "<p>1/1 - Kl. 24.30</p>")],
    [
      getOrstedProgramme,
      `<div class="entry-content">${orstedWeek("Film", "Mandag den 30. Februar 2027: kl. 19.30")}</div>`,
    ],
    [
      getOrstedProgramme,
      `<div class="entry-content">${orstedWeek("Film", "Mandag den 1. Januar: kl. 19.60")}</div>`,
    ],
    [
      getOrstedProgramme,
      `<div class="entry-content">${orstedWeek("Film", "New layout")}</div>`,
    ],
    [getFanoProgramme, "<html>Maintenance</html>"],
    [getOrstedProgramme, "<html>Maintenance</html>"],
  ] as const) {
    serve(body);
    await expect(provider()).rejects.toThrow();
    fetchSpy?.mockRestore();
  }
});

test("both sources reject HTTP failures", async () => {
  serve("Unavailable", 503);
  await expect(getFanoProgramme()).rejects.toThrow("HTTP 503");
  await expect(getOrstedProgramme()).rejects.toThrow("HTTP 503");
});
