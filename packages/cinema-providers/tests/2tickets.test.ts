import { expect, test } from "bun:test";

import { get2TicketsMovies } from "@waslaeuftin/cinema-providers/internal/providers/2tickets/get2TicketsMovies";

const venue = `<div class="titolo-card"><div class="meta-line"><span>TEATRO PROSA</span></div></div>
<div class="titolo-card"><div class="meta-line"><span>CINEMA</span><span>107 min</span></div>
<h3 class="titolo-title">Sale &amp; mare</h3>
<a class="btn-fasticket" href="/Biglietto/Acquisto/Checkout/73/5767?settore=C">FASTicket</a></div>`;
const times = `orariServer.push({idEvento: 88, idEventoEse: 72, data: '2027-07-12', ora: '21:25', sala: "Blu", postiLiberi: 18, is3D: false, isVO: true, isAtmos: false, titolo: ""});
const CONFIG = {idTitolo: 73, idEsercizio: 5767, tipoSettore: "C"};`;
const read = (body: string) =>
  get2TicketsMovies(9, "5767", (url) =>
    Promise.resolve({
      status: 200,
      body: url.includes("/Checkout/74/")
        ? `var orariServer = []; const CONFIG = {idTitolo: 74, idEsercizio: 5767, tipoSettore: "C"};`
        : url.includes("/Checkout/")
          ? body
          : venue + venue.replace("/73/", "/74/"),
    }),
  );

test("2Tickets includes only film performances in Rome time without claiming complete coverage", async () => {
  const catalog = await read(times);
  expect(catalog.completeCinemaPrograms).toBeUndefined();
  expect(catalog.movies).toHaveLength(1);
  expect(catalog.showings).toHaveLength(1);
  expect(catalog.showings[0]).toMatchObject({
    provider: "2Tickets",
    providerFilmId: "5767:73",
    providerSessionId: "5767:88",
    movieName: "Sale & mare",
    dateTime: new Date("2027-07-12T19:25:00Z"),
    showingAdditionalData: ["Blu", "VO"],
    bookingUrl:
      "https://www.2tickets.it/Biglietto/Acquisto/Checkout/73/5767?settore=C",
  });
});

test("2Tickets rejects a different venue, title, ambiguous time or conflicting performance", async () => {
  for (const page of [
    times.replace("5767", "5768"),
    times.replace("73", "71"),
    times.replace("07-12", "10-31").replace("21:25", "02:25"),
    times + times.replace("21:25", "21:30"),
  ])
    await Promise.resolve(expect(read(page)).rejects.toThrow());
});
