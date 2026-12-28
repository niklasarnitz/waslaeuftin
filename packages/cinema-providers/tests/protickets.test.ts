/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import { getProTicketsMovies } from "@waslaeuftin/cinema-providers/internal/providers/protickets/getProTicketsMovies";

let fetchSpy = spyOn(globalThis, "fetch");
let nowSpy = spyOn(Date, "now");
beforeEach(() => {
  fetchSpy = spyOn(globalThis, "fetch");
  nowSpy = spyOn(Date, "now").mockReturnValue(
    Date.parse("2027-01-01T12:00:00Z"),
  );
});
afterEach(() => {
  fetchSpy.mockRestore();
  nowSpy.mockRestore();
});
const respond = (html: string, status = 200) =>
  fetchSpy.mockResolvedValue(new Response(html, { status }));
const fullTitle = "Leg med Alfons Åberg - dansk tale & venner";
const classicCard = (
  session = "52173",
  time = "12:00",
  href = `StartReservation.php?PerfID=${session}`,
) => `
  <div class="cal-ShowPerf-Show">
    <div class="cal-ShowPerf-ShowTitle">Leg med Alfons Åberg - dansk </div>
    <a href="ShowInfo.php?ShowID=3597">Læs mere</a>
    <a href="${href}" title="Leg med Alfons Åberg - dansk tale &amp; venner&#013;Sal 1&#013;Udsolgt">
      <li class="cal-ShowPerf-Time">${time}<span class="cal-ShowPerf-Letter">A</span></li>
    </a>
  </div>`;
const classic = (cards = classicCard(), date = "Lørdag d. 2. Januar 2027") => `
  <div class="calDateMain"><div class="cal-ShowPerf-Date">${date}</div>${cards}</div>`;
const modernCard = (session = "22275", time = "13:30") => `
  <div class="ptCurrentMoviesSliderItem">
    <a href="/ProTickets/php/StartReservation.php?PerfID=${session}"><img></a>
    <h5><a href="/ProTickets/php/StartReservation.php?PerfID=${session}">Avengers: Doomsday</a></h5>
    <div class="ptCurrentMoviesSliderBtn"><a href="/ProTickets/php/StartReservation.php?PerfID=${session}"><span>Kl. ${time}</span></a></div>
  </div>`;
const modern = (cards = modernCard(), date = "02-01-2027") => `
  <div class="ptMoviesToday"><div class="ptCommonHeading"><h4>${date}</h4></div>${cards}</div>`;
const slots = `
  <div class="day-row" id="2027-01-02"><div class="perf-item">
    <a href="/ProTickets/php/CD-showInfo.php?ShowID=2906"><img></a>
    <div class="showtitle"><h5>Hexe: Den Magiske Verden</h5></div>
    <div class="showTextType">(Børnebio)</div>
    <a href="/ProTickets/php/StartReservation.php?PerfID=16100#dates"><span>kl. 11:00</span></a>
  </div></div>`;
const wordpress = (heading = "I morgen", date = "2027-01-02") => `
  <select id="calendarfilter-day"><option value="">Alle dage</option><option value="${date}">Lørdag den 2. januar</option></select>
  <div class="perfs"><h3 class="weekday-title">${heading}</h3><div class="weekday four-columns">
    <div class="perf item active"><div class="showtitle"><h4><a href="https://billet.kinorevuen.dk/ProTickets/php/StartReservation.php?PerfID=22073">Angry Birds 3 Filmen  m. Dansk tale</a></h4></div>
    <div class="perftime"><a href="https://billet.kinorevuen.dk/ProTickets/php/StartReservation.php?PerfID=22073" title="Udsolgt">14:00</a><a class="info" href="/shows/angry-birds/">Info</a></div></div>
  </div></div>`;

test("classic calendars retain full tooltip titles, native IDs, rooms and Copenhagen time", async () => {
  for (const id of ["kombi", "fotorama-hammel"]) {
    respond(classic());
    const catalog = await getProTicketsMovies(901, id);
    expect(fetchSpy).toHaveBeenLastCalledWith(
      `https://${id}.dk/ProTickets/php/ShowPerfs.php`,
      expect.objectContaining({ redirect: "error" }),
    );
    expect(catalog.provider).toBe("ProTickets");
    expect(catalog.fetchedCinemaIds).toEqual([901]);
    expect(catalog.completeCinemaPrograms).toBeUndefined();
    expect(catalog.movies).toHaveLength(1);
    expect(catalog.movies[0]).toMatchObject({
      providerFilmId: `${id}:show:3597`,
      name: fullTitle,
    });
    expect(catalog.showings).toHaveLength(1);
    expect(catalog.showings[0]).toMatchObject({
      cinemaId: 901,
      provider: "ProTickets",
      providerSessionId: `${id}:52173`,
      movieName: fullTitle,
      dateTime: new Date("2027-01-02T11:00:00Z"),
      bookingUrl: `https://${id}.dk/ProTickets/php/StartReservation.php?PerfID=52173`,
      showingAdditionalData: ["Sal 1"],
    });
  }
  expect(fetchSpy).toHaveBeenCalledTimes(2);
});

test("Slotsbio uses ISO day IDs, ShowIDs and the real fragment-bearing ticket link", async () => {
  respond(slots);
  const catalog = await getProTicketsMovies(902, "slotsbio");
  expect(fetchSpy.mock.calls[0]?.[0]).toBe("https://slotsbio.dk/kalender");
  expect(catalog.showings[0]).toMatchObject({
    providerFilmId: "slotsbio:show:2906",
    providerSessionId: "slotsbio:16100",
    movieName: "Hexe: Den Magiske Verden",
    dateTime: new Date("2027-01-02T10:00:00Z"),
    bookingUrl:
      "https://slotsbio.dk/ProTickets/php/StartReservation.php?PerfID=16100#dates",
    showingAdditionalData: ["(Børnebio)"],
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("modern calendars ignore duplicate poster/title links and retain Nibe's site-linked filter", async () => {
  for (const id of ["aarsteaterbio", "kino-nibe"]) {
    respond(modern(modernCard() + modernCard()));
    const catalog = await getProTicketsMovies(903, id);
    expect(fetchSpy.mock.calls.at(-1)?.[0]).toBe(
      `https://${id}.dk/ProTickets/php/ShowPerfs.php${id === "kino-nibe" ? "?ShowTypeIDs=80,60,94" : ""}`,
    );
    expect(catalog.showings).toHaveLength(1);
    expect(catalog.showings[0]).toMatchObject({
      providerSessionId: `${id}:22275`,
      providerFilmId: `${id}:title:Avengers: Doomsday`,
      dateTime: new Date("2027-01-02T12:30:00Z"),
    });
    expect(catalog.completeCinemaPrograms).toBeUndefined();
  }
});

test("WordPress resolves missing years from the date selector and keeps the billet host", async () => {
  for (const heading of ["I morgen", "Lørdag den 2. januar"]) {
    respond(wordpress(heading));
    const catalog = await getProTicketsMovies(904, "kinorevuen");
    expect(catalog.showings).toHaveLength(1);
    expect(catalog.showings[0]).toMatchObject({
      providerSessionId: "kinorevuen:22073",
      movieName: "Angry Birds 3 Filmen m. Dansk tale",
      dateTime: new Date("2027-01-02T13:00:00Z"),
      bookingUrl:
        "https://billet.kinorevuen.dk/ProTickets/php/StartReservation.php?PerfID=22073",
    });
  }
  respond(wordpress("I morgen", "2028-01-02"));
  await expect(getProTicketsMovies(904, "kinorevuen")).rejects.toThrow(
    "date mismatch",
  );
  respond(wordpress("Søndag den 3. januar"));
  await expect(getProTicketsMovies(904, "kinorevuen")).rejects.toThrow(
    "date mismatch",
  );
});

test("summer offsets are applied and nonexistent/ambiguous local showtimes are rejected", async () => {
  respond(modern(modernCard("1", "13:30"), "01-07-2027"));
  expect(
    (await getProTicketsMovies(905, "aarsteaterbio")).showings[0]?.dateTime,
  ).toEqual(new Date("2027-07-01T11:30:00Z"));
  for (const date of ["28-03-2027", "31-10-2027"]) {
    respond(modern(modernCard("1", "02:30"), date));
    await expect(getProTicketsMovies(905, "aarsteaterbio")).rejects.toThrow(
      "Copenhagen showtime",
    );
  }
});

test("bad configuration never fetches, including prototype keys and arbitrary hosts", async () => {
  for (const id of ["unknown", "__proto__", "constructor", "https://evil.test"])
    await expect(getProTicketsMovies(1, id)).rejects.toThrow("configuration");
  await expect(getProTicketsMovies(0, "kombi")).rejects.toThrow(
    "configuration",
  );
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("HTTP, unknown layouts, malformed fields and conflicting sessions fail closed", async () => {
  respond("unavailable", 503);
  await expect(getProTicketsMovies(1, "kombi")).rejects.toThrow("HTTP 503");
  respond("<html>blocked</html>");
  await expect(getProTicketsMovies(1, "kombi")).rejects.toThrow("unrecognised");
  for (const html of [
    classic(classicCard("0")),
    classic(classicCard("1", "25:00")),
    classic(classicCard("1", "12:00") + classicCard("1", "13:00")),
    classic(classicCard(), "Lørdag d. 31. Februar 2027"),
  ]) {
    respond(html);
    await expect(getProTicketsMovies(1, "kombi")).rejects.toThrow();
  }
  respond(
    classic().replace(
      'title="Leg med Alfons Åberg - dansk tale &amp; venner',
      'title="',
    ),
  );
  await expect(getProTicketsMovies(1, "kombi")).rejects.toThrow(
    "missing title",
  );
});

test("reservation URLs must match the venue's verified HTTPS host and exact path", async () => {
  for (const href of [
    "https://evil.test/ProTickets/php/StartReservation.php?PerfID=1",
    "https://kombi.dk.evil.test/ProTickets/php/StartReservation.php?PerfID=1",
    "http://kombi.dk/ProTickets/php/StartReservation.php?PerfID=1",
    "https://user@kombi.dk/ProTickets/php/StartReservation.php?PerfID=1",
    "/checkout?PerfID=1",
    "StartReservation.php?PerfID=1&amp;PerfID=2",
  ]) {
    respond(classic(classicCard("1", "12:00", href)));
    await expect(getProTicketsMovies(1, "kombi")).rejects.toThrow(
      "untrusted booking",
    );
  }
});

test("past sessions and recognised empty calendars never imply complete coverage", async () => {
  respond(modern(modernCard(), "31-12-2026"));
  const past = await getProTicketsMovies(1, "aarsteaterbio");
  expect(past.movies).toEqual([]);
  expect(past.showings).toEqual([]);
  expect(past.completeCinemaPrograms).toBeUndefined();
  respond(classic(""));
  const empty = await getProTicketsMovies(1, "kombi");
  expect(empty.showings).toEqual([]);
  expect(empty.completeCinemaPrograms).toBeUndefined();
});
