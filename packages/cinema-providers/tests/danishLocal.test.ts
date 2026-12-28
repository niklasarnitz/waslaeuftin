/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { afterEach, expect, spyOn, test } from "bun:test";

import { getDanishLocalMovies } from "@waslaeuftin/cinema-providers/internal/providers/danish-local/getDanishLocalMovies";
import { getGlamsbjergMovies } from "@waslaeuftin/cinema-providers/internal/providers/glamsbjerg/getGlamsbjergMovies";
import { getHerlevMovies } from "@waslaeuftin/cinema-providers/internal/providers/herlev/getHerlevMovies";

afterEach(() => {
  fetchSpy?.mockRestore();
  clockSpy?.mockRestore();
});
let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
let clockSpy: ReturnType<typeof spyOn<typeof Date, "now">> | undefined;
function serve(body: string, status = 200) {
  clockSpy = spyOn(Date, "now").mockReturnValue(
    Date.parse("2026-12-28T12:00:00Z"),
  );
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(new Response(body, { status })),
  );
}

test("Korinth rolls January forward, skips past times and deduplicates listings", async () => {
  serve(`<table><tr><td>Uge 53<br>Fjord<br>Søndag d. 27/12 kl. 19.30<br>
    Fredag d. 1/1 kl. 19.30<br>Fredag d. 1/1 kl. 19.30</td></tr></table>`);
  const catalog = await getDanishLocalMovies(5, "korinth");
  expect(catalog.showings).toHaveLength(1);
  expect(catalog.showings[0]).toMatchObject({
    movieName: "Fjord",
    dateTime: new Date("2027-01-01T18:30:00Z"),
    bookingUrl: null,
  });
  expect(catalog.completeCinemaPrograms).toBeUndefined();
});

test("Korinth rejects a stale weekday", async () => {
  serve(
    `<table><tr><td>Uge 53<br>Fjord<br>Mandag d. 1/1 kl. 19.30</td></tr></table>`,
  );
  await expect(getDanishLocalMovies(5, "korinth")).rejects.toThrow("weekday");
});

test("Lønstrup stops importing when the reviewed posters change", async () => {
  serve(
    `<h3>Vinter-forår 2027</h3><img class="swiper-lazy" src="/page.jpg?etag=new">`,
  );
  await expect(getDanishLocalMovies(6, "lonstrup")).rejects.toThrow(
    "review updated",
  );
});

// Reduced from the direct programme on 28 December 2026: month colspan maps
// columns across New Year, while the hidden SHOW_ID is NOT the session ID.
const glamsbjerg = (
  month = "December 2026",
  day = "29 Tir",
  time = "19:30",
) => `
<table><tr><td><font size="5">Jumanji: Open World</font></td></tr>
<tr><td><div id="handling-1404">Film synopsis</div></td></tr>
<tr><td><form name="resfrm2" method="POST" action="/index.php">
<input name="SHOW_ID" value="1404"><input name="ALT_SHOW_ID" value="10">
<table><tr><td class="show_header" colspan="1">${month}</td>
<td class="show_header" colspan="1">Januar 2027</td></tr>
<tr><td class="show_header2">${day}</td><td class="show_header2">1 Fre</td></tr>
<tr><td class="show_times"><a href="/index.php?res"
onclick="document.forms.resfrm2 .SHOW_ID.value='7708';document.forms.resfrm2 .ALT_SHOW_ID.value='0';document.forms.resfrm2.submit();return false;">${time}</a></td>
<td class="show_times"><a href="/index.php?res"
onclick="document.forms.resfrm2 .SHOW_ID.value='7711';document.forms.resfrm2.submit();return false;">19:30</a></td></tr>
</table></form></td></tr></table>`;

const film = {
  id: "6b2264ed178d1147a645fc5f",
  title: "Søndagsfilm: Faderhuset",
  fullUrl: "/forestillinger/sondagsfilm-faderhuset",
  startDate: 1800799200991,
  // Deliberately unrelated: the adapter must not forward arbitrary body links.
  body: '<a href="https://evil.example/checkout">Køb billet</a>',
};
const herlev = (upcoming: unknown[] = [film]) =>
  JSON.stringify({
    collection: { id: "5d7f750d888dc609030ac7b4" },
    website: { timeZone: "Europe/Copenhagen" },
    upcoming,
    past: [
      { ...film, id: "696ad847768b13ab8f92f466", startDate: 1797325200000 },
    ],
    pagination: {
      nextPage: true,
      nextPageUrl: "/forestillinger?offset=1781776714561",
    },
  });

test("Glamsbjerg preserves native IDs and explicit years across month colspans", async () => {
  serve(glamsbjerg());
  const catalog = await getGlamsbjergMovies(9, "glamsbjergbiograf");
  expect(catalog.provider).toBe("Glamsbjerg");
  expect(catalog.movies).toHaveLength(1);
  expect(catalog.movies[0]?.providerFilmId).toBe("glamsbjergbiograf:1404");
  expect(
    catalog.showings.map((show) => [
      show.providerSessionId,
      show.dateTime.toISOString(),
    ]),
  ).toEqual([
    ["glamsbjergbiograf:7708", "2026-12-29T18:30:00.000Z"],
    ["glamsbjergbiograf:7711", "2027-01-01T18:30:00.000Z"],
  ]);
  expect(
    catalog.showings.every(
      (show) =>
        show.bookingUrl === "https://glamsbjergbiograf.dk/index.php?program",
    ),
  ).toBe(true);
  expect(catalog.completeCinemaPrograms).toBeUndefined();
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy?.mock.calls[0]?.[1]?.method).toBeUndefined();
});

test("Glamsbjerg uses Copenhagen summer time and never uses alternate/zero IDs", async () => {
  serve(
    glamsbjerg("Juli 2027", "1 Tor").replace(
      "SHOW_ID.value='7711'",
      "SHOW_ID.value='0'",
    ),
  );
  const catalog = await getGlamsbjergMovies(9, "glamsbjergbiograf");
  expect(catalog.showings).toHaveLength(1);
  expect(catalog.showings[0]?.dateTime.toISOString()).toBe(
    "2027-07-01T17:30:00.000Z",
  );
});

test("Glamsbjerg rejects impossible dates, DST gaps/folds and calendar drift", async () => {
  const bad = [
    glamsbjerg("Februar 2027", "30 Tir"),
    glamsbjerg("Marts 2027", "28 Søn", "02:30"),
    glamsbjerg("Oktober 2027", "31 Søn", "02:30"),
    glamsbjerg().replace('colspan="1"', 'colspan="2"'),
  ];
  for (const body of bad) {
    serve(body);
    await expect(getGlamsbjergMovies(9, "glamsbjergbiograf")).rejects.toThrow();
    fetchSpy?.mockRestore();
    clockSpy?.mockRestore();
  }
});

test("Glamsbjerg ignores past shows but rejects reused session IDs", async () => {
  serve(
    glamsbjerg("December 2025").replace(
      "SHOW_ID.value='7711'",
      "SHOW_ID.value='7708'",
    ),
  );
  await expect(getGlamsbjergMovies(9, "glamsbjergbiograf")).rejects.toThrow(
    "conflicting session",
  );
});

test("Glamsbjerg deduplicates identical session links", async () => {
  serve(
    glamsbjerg().replace(
      '<td class="show_times"><a',
      '<td class="show_times"><a onclick="SHOW_ID.value=\'7708\'">19:30</a><a',
    ),
  );
  expect(
    (await getGlamsbjergMovies(9, "glamsbjergbiograf")).showings,
  ).toHaveLength(2);
});

test("Herlev filters the mixed calendar and preserves native event IDs and year", async () => {
  serve(
    herlev([
      film,
      { title: "Herlev Teater: Fyrtøjet" },
      { title: "Offentlige foredrag i Naturvidenskab: Tang" },
      { title: "PRIPS ORKESTER - Foyerkoncert" },
      { title: "Bog &amp; bio – Den fremmede" },
      { title: "Bønderne - Film med Herlev Billedskole" },
      { title: "AFLYST - Søndagsfilm: Hjem" },
      { ...film, id: "696ad847768b13ab8f92f466", startDate: 1797325200000 },
    ]),
  );
  const catalog = await getHerlevMovies(10, "teaterbio");
  expect(catalog.provider).toBe("HerlevTeaterbio");
  expect(catalog.movies).toHaveLength(1);
  expect(catalog.showings).toHaveLength(1);
  expect(catalog.showings[0]).toMatchObject({
    providerSessionId: "teaterbio:6b2264ed178d1147a645fc5f",
    providerFilmId: "teaterbio:6b2264ed178d1147a645fc5f",
    movieName: "Faderhuset",
    bookingUrl:
      "https://www.teaterbio.dk/forestillinger/sondagsfilm-faderhuset",
  });
  expect(catalog.showings[0]?.dateTime.toISOString()).toBe(
    "2027-01-24T14:00:00.000Z",
  );
  expect(catalog.completeCinemaPrograms).toBeUndefined();
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("Herlev supports door-only morning films and UTC summer instants", async () => {
  serve(
    herlev([
      {
        ...film,
        title: "Formiddagsfilm: A &amp; B",
        startDate: Date.parse("2027-07-06T08:00:00Z"),
      },
    ]),
  );
  const result = await getHerlevMovies(10, "teaterbio");
  expect(result.movies[0]?.name).toBe("A & B");
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    "2027-07-06T08:00:00.000Z",
  );
});

test("Herlev deduplicates native events and rejects identity conflicts", async () => {
  serve(herlev([film, film]));
  expect((await getHerlevMovies(10, "teaterbio")).showings).toHaveLength(1);
  fetchSpy?.mockRestore();
  clockSpy?.mockRestore();
  serve(herlev([film, { ...film, startDate: film.startDate + 60_000 }]));
  await expect(getHerlevMovies(10, "teaterbio")).rejects.toThrow(
    "conflicting event",
  );
});

test("Herlev rejects unsafe links, malformed timestamps and wrong source identity", async () => {
  for (const body of [
    herlev([{ ...film, fullUrl: "//evil.example/forestillinger/film" }]),
    herlev([{ ...film, fullUrl: "/forestillinger/../checkout" }]),
    herlev([{ ...film, startDate: "2027-01-24T15:00:00" }]),
    herlev().replace("5d7f750d888dc609030ac7b4", "another-venue"),
    herlev().replace("Europe/Copenhagen", "Europe/London"),
  ]) {
    serve(body);
    await expect(getHerlevMovies(10, "teaterbio")).rejects.toThrow();
    fetchSpy?.mockRestore();
    clockSpy?.mockRestore();
  }
});

test("both adapters reject unrecognized/failed responses and wrong configuration", async () => {
  serve("Unavailable", 503);
  await expect(getGlamsbjergMovies(9, "glamsbjergbiograf")).rejects.toThrow(
    "HTTP 503",
  );
  await expect(getHerlevMovies(10, "teaterbio")).rejects.toThrow("HTTP 503");
  await expect(getGlamsbjergMovies(9, "other")).rejects.toThrow(
    "invalid cinema",
  );
  await expect(getHerlevMovies(10, "other")).rejects.toThrow("invalid cinema");
  fetchSpy?.mockRestore();
  clockSpy?.mockRestore();
  serve("<html>maintenance</html>");
  await expect(getGlamsbjergMovies(9, "glamsbjergbiograf")).rejects.toThrow(
    "unrecognized programme",
  );
});
