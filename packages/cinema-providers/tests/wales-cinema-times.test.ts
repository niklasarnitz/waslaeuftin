/* eslint-disable @typescript-eslint/await-thenable -- Bun async assertions. */
import { expect, test } from "bun:test";

import { getCinemaTimesMovies } from "@waslaeuftin/cinema-providers/internal/providers/wales/cinemaTimes";

const now = new Date("2026-07-01T12:00:00Z");
const page = `<link rel="canonical" href="https://cinematimes.com/uk/cardiff/cinemas/cineworld-cardiff/">
<h1>Cineworld Cardiff</h1>
<div data-sp-day="2026-07-02"><div data-view-panel="film">
<article data-title="Athimanoharam" data-row="athimanoharam">
<a class="time-button" data-time="19:05" data-format="4dx" href="https://web.cineworld.co.uk/order/showtimes/055-332625/seats"></a>
</article></div></div>`;
const read = (html: string) =>
  getCinemaTimesMovies(
    12,
    "CineworldUK",
    "X078M",
    () => Promise.resolve(html),
    now,
  );

test("CinemaTimes keeps official checkout IDs, London time and partial coverage", async () => {
  const catalog = await read(page);
  expect(catalog.completeCinemaPrograms).toEqual([]);
  expect(catalog.showings[0]).toMatchObject({
    providerSessionId: "X078M:055-332625",
    dateTime: new Date("2026-07-02T18:05:00Z"),
    showingAdditionalData: ["4DX"],
  });
  const odeon = page
    .replace("cineworld-cardiff", "odeon-cardiff")
    .replace("Cineworld Cardiff", "ODEON Cardiff")
    .replace(
      "web.cineworld.co.uk/order/showtimes/055-332625/seats",
      "www.odeon.co.uk/ticketing/seat-picker/?showtimeId=954-117730",
    );
  const result = await getCinemaTimesMovies(
    13,
    "OdeonUK",
    "954",
    () => Promise.resolve(odeon),
    now,
  );
  expect(result.showings[0]?.providerSessionId).toBe("954:954-117730");
});

test("CinemaTimes rejects misrouted bookings, stale schedules and conflicting times", async () => {
  for (const html of [
    page.replace("055-", "053-"),
    page.replace(".co.uk/", ".co.uk.invalid/"),
    page.replace("2026-07-02", "2026-06-30"),
    page + page.slice(page.indexOf("<div")).replace("19:05", "20:05"),
  ])
    await expect(read(html)).rejects.toThrow();
});
