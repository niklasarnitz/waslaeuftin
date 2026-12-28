/* eslint-disable @typescript-eslint/require-await -- HTTP fixture doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import moment from "moment-timezone";

import { getArcMovies } from "../src/providers/ireland/arc";
import { getImcMovies } from "../src/providers/ireland/imc";

let restoreClock: () => void;
beforeEach(() => {
  const clock = spyOn(Date, "now").mockReturnValue(
    Date.parse("2027-07-01T22:30:00Z"),
  );
  restoreClock = () => clock.mockRestore();
});
afterEach(() => restoreClock());

const response =
  (body: string, status = 200) =>
  async () =>
    new Response(body, { status });
const imc = (date = "01-07-2027", time = "20:30", perf = "180205") => `
<a class="date-card-link active" href="/film-times/galway-headford-road/${date}#dateD"></a>
<div id="movie-results-container"><div class="film_card"><h2>A &amp; B</h2>
<div id="trailer112607"></div><div class="film_card_details">Runtime: 106 minutes</div>
<div class="film_card_times"><a class="times_button f_2D" href="
https://booking.imc.ie/booking/?cinema=galwayheadfordroad&amp;stage=tickets&amp;perf=${perf}
">${time}</a></div></div></div>`;
const arc = (
  date = "2027-07-01",
  time = "20:55",
  perf = "224900",
  tab = true,
) => {
  const day = moment.tz(date, "Europe/Dublin");
  return `${tab ? `<div id="scheduleTabs"><button data-target="${day.unix()}" data-picka="${day.format("DD/MM/YYYY")}"></button></div>` : ""}
<div class="whatson_panel" id="panel_${day.unix()}"><div class="grid-container-border">
<h2><a href="/event/108023">A &amp; B</a></h2><p>Running time: <span>140 mins</span></p>
<a class="btn-perf" href="https://gatecork.admit-one.eu/tickets/?perfCode=${perf}"><span>${time} - <small>23:15</small></span></a>
</div></div>`;
};

test("IMC preserves native IDs, booking links and Dublin summer time without replacement claims", async () => {
  const result = await getImcMovies(
    12,
    "galway-headford-road",
    response(imc()),
  );
  expect(result.provider).toBe("IMC");
  expect(result.fetchedCinemaIds).toEqual([12]);
  expect(result.movies[0]).toMatchObject({
    name: "A & B",
    providerFilmId: "112607",
    evidence: { runtimeMinutes: 106 },
  });
  expect(result.showings[0]).toMatchObject({
    providerSessionId: "galway-headford-road:180205",
    dateTime: new Date("2027-07-01T19:30:00Z"),
    showingAdditionalData: ["2D"],
    sourceMetadata: { timezone: "Europe/Dublin" },
  });
  expect(result.showings[0]?.bookingUrl).toContain("perf=180205");
  expect(result.completeCinemaPrograms).toBeUndefined();
  const duplicate = imc().replace(
    "</div></div></div>",
    /<a class="times_button[\s\S]*?<\/a>/.exec(imc())?.[0] +
      "</div></div></div>",
  );
  expect(
    (await getImcMovies(12, "galway-headford-road", response(duplicate)))
      .showings,
  ).toHaveLength(1);
});

test("IMC films without trailers retain the poster's native film identity", async () => {
  const body = imc().replace(
    '<div id="trailer112607"></div>',
    '<img class="poster_image" src="https://media.imc.ie/wp-content/uploads/posters/112607.jpg">',
  );
  const result = await getImcMovies(12, "galway-headford-road", response(body));
  expect(result.movies[0]?.providerFilmId).toBe("112607");
  await expect(
    getImcMovies(
      12,
      "galway-headford-road",
      response(body.replace("<h2>", '<div id="trailer999"></div><h2>')),
    ),
  ).rejects.toThrow("conflicting film identity");
});

const futureLinks = `
<a class="date-card-link" href="/film-times/galway-headford-road/02-07-2027#dateD"></a>
<a class="date-card-link" href="/film-times/galway-headford-road/02-07-2027/#dateD"></a>
<a class="date-card-link advance-link" href="/advance-bookings/galway-headford-road/"></a>`;
const emptyToday = `<a class="date-card-link active" href="/film-times/galway-headford-road/01-07-2027#dateD"></a><div id="movie-results-container"></div>`;

test("IMC follows each published date once and handles empty late-night today upsert-only", async () => {
  for (const today of [emptyToday, imc()]) {
    const calls: string[] = [];
    const result = await getImcMovies(
      12,
      "galway-headford-road",
      async (url) => {
        calls.push(url);
        return new Response(
          url.includes("/advance-bookings/")
            ? '<div id="movie-results-container"></div>'
            : url.endsWith("/today/")
              ? today + futureLinks
              : imc("02-07-2027", "12:15", "180206"),
        );
      },
    );
    expect(calls).toEqual([
      "https://imc.ie/film-times/galway-headford-road/today/",
      "https://imc.ie/film-times/galway-headford-road/02-07-2027/",
      "https://imc.ie/advance-bookings/galway-headford-road/",
    ]);
    expect(result.showings).toHaveLength(today === emptyToday ? 1 : 2);
    expect(result.movies).toHaveLength(1);
    expect(result.showings.at(-1)?.dateTime.toISOString()).toBe(
      "2027-07-02T11:15:00.000Z",
    );
    expect(result.completeCinemaPrograms).toBeUndefined();
  }
});

test("IMC rejects incorrect future dates/venues, challenges and failed dated requests without partial success", async () => {
  for (const body of [
    imc(),
    imc("03-07-2027"),
    imc("02-07-2027").replaceAll("galway-headford-road", "athlone"),
    "<html>challenge</html>",
  ]) {
    await expect(
      getImcMovies(
        12,
        "galway-headford-road",
        async (url) =>
          new Response(url.endsWith("/today/") ? imc() + futureLinks : body),
      ),
    ).rejects.toThrow();
  }
  for (const status of [302, 403, 429, 500])
    await expect(
      getImcMovies(
        12,
        "galway-headford-road",
        async (url) =>
          new Response(
            url.endsWith("/today/") ? imc() + futureLinks : "failed",
            { status: url.endsWith("/today/") ? 200 : status },
          ),
      ),
    ).rejects.toThrow("HTTP");
  await expect(
    getImcMovies(12, "galway-headford-road", async (url) => {
      if (url.endsWith("/today/")) return new Response(imc() + futureLinks);
      throw new Error("dated timeout");
    }),
  ).rejects.toThrow("dated timeout");
  for (const link of [
    futureLinks.replaceAll("galway-headford-road", "athlone"),
    futureLinks.replaceAll("/film-times/", "https://evil.test/film-times/"),
    futureLinks.replaceAll("02-07-2027", "31-02-2027"),
  ])
    await expect(
      getImcMovies(12, "galway-headford-road", response(imc() + link)),
    ).rejects.toThrow();
  await expect(
    getImcMovies(12, "galway-headford-road", response(emptyToday)),
  ).rejects.toThrow("empty");
});

test("Arc reads visible and advance panels, deduplicates sessions and uses starts not ends", async () => {
  const result = await getArcMovies(
    13,
    "cork",
    response(arc() + arc("2027-07-03", "18:20", "224901", false)),
  );
  expect(result.provider).toBe("Arc");
  expect(result.movies).toHaveLength(1);
  expect(result.showings).toHaveLength(2);
  expect(result.showings[0]).toMatchObject({
    providerSessionId: "cork:gatecork.admit-one.eu:224900",
    dateTime: new Date("2027-07-01T19:55:00Z"),
    sourceMetadata: { timezone: "Europe/Dublin" },
  });
  expect(result.movies[0]?.evidence?.runtimeMinutes).toBe(140);
  expect(result.completeCinemaPrograms).toBeUndefined();
  expect(
    (
      await getArcMovies(
        13,
        "cork",
        response(arc() + arc("2027-07-01", "20:55", "224900", false)),
      )
    ).showings,
  ).toHaveLength(1);
});

test("both providers fail closed on HTTP errors, empty/challenge pages and unsafe configuration", async () => {
  for (const [provider, slug] of [
    [getImcMovies, "galway-headford-road"],
    [getArcMovies, "cork"],
  ] as const) {
    for (const status of [403, 429, 500])
      await expect(
        provider(1, slug, response("denied", status)),
      ).rejects.toThrow("HTTP");
    for (const body of ["", "<html>challenge</html>"])
      await expect(provider(1, slug, response(body))).rejects.toThrow();
    for (const invalid of [
      "../cork",
      "cork.evil.test",
      "https://cork.arccinema.ie",
      "unknown",
      "ballymena",
    ])
      await expect(
        provider(1, invalid, async () => {
          throw new Error("must not fetch");
        }),
      ).rejects.toThrow("configuration");
    await expect(provider(-1, slug, response(""))).rejects.toThrow(
      "configuration",
    );
    await expect(
      provider(1, slug, async () => {
        throw new Error("timeout");
      }),
    ).rejects.toThrow("timeout");
  }
});

test("malformed identities, conflicting sessions, unsafe booking links and DST ambiguity reject", async () => {
  for (const body of [
    imc("30-02-2027"),
    imc(undefined, "25:20"),
    imc(undefined, undefined, ""),
    imc().replace("booking.imc.ie", "evil.test"),
    imc().replace("trailer112607", "trailer"),
    imc("28-03-2027", "01:30"),
    imc("31-10-2027", "01:30"),
    imc() + imc().replace("20:30", "21:30"),
  ])
    await expect(
      getImcMovies(1, "galway-headford-road", response(body)),
    ).rejects.toThrow();
  for (const body of [
    arc(undefined, "25:20"),
    arc(undefined, undefined, ""),
    arc().replace("gatecork.admit-one.eu", "gatecork.admit-one.eu.evil.test"),
    arc().replace("/event/108023", "/event/no"),
    arc("2027-03-28", "01:30"),
    arc("2027-10-31", "01:30"),
    arc() + arc("2027-07-01", "21:30", "224900", false),
  ])
    await expect(getArcMovies(1, "cork", response(body))).rejects.toThrow();
});

for (const [provider, slugs] of [
  [
    getImcMovies,
    [
      "athlone",
      "ballina",
      "carlow",
      "clonmel",
      "dun-laoghaire",
      "dundalk",
      "galway-headford-road",
      "galway-oranmore",
      "kilkenny-barrack-street",
      "mullingar",
      "santry",
      "savoy",
      "thurles",
      "tullamore",
    ],
  ],
  [
    getArcMovies,
    ["cork", "drogheda", "ennis", "mallow", "midleton", "navan", "wexford"],
  ],
] as const)
  for (const slug of slugs) {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- Opt-in network test, not a cached build input.
    test.skipIf(process.env.LIVE_CINEMA_PROVIDERS !== "1")(
      `live ${provider === getImcMovies ? "IMC" : "Arc"} ${slug} public programme`,
      async () => {
        restoreClock();
        const urls: string[] = [];
        const result = await provider(1, slug, (url, init) => {
          urls.push(url);
          return fetch(url, init);
        });
        expect(result.showings.length).toBeGreaterThan(0);
        expect(
          result.showings.every(
            (show) =>
              show.providerSessionId &&
              show.bookingUrl &&
              Number.isFinite(show.dateTime.valueOf()),
          ),
        ).toBe(true);
        expect(result.completeCinemaPrograms).toBeUndefined();
        console.log(
          `${slug}: ${result.movies.length} films, ${result.showings.length} sessions, ${urls.length} pages`,
        );
        if (provider === getImcMovies) {
          expect(urls.length).toBeGreaterThan(1);
          expect(new Set(urls).size).toBe(urls.length);
          expect(
            result.showings.some(
              (show) =>
                moment(show.dateTime).tz("Europe/Dublin").format("YYYY-MM-DD") >
                moment.tz("Europe/Dublin").format("YYYY-MM-DD"),
            ),
          ).toBe(true);
        }
      },
      120_000,
    );
  }

test("IMC advance dates roll over, normalize public tags and deduplicate dated identities", async () => {
  spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-28T12:00:00Z"));
  const today = imc("28-12-2026", "14:45", "169272");
  const advance = imc("29-01-2027", "14:45", "169273")
    .replace(
      '<div class="film_card_times">',
      '<div class="film_card_times"><h3>Fri 29 January</h3>',
    )
    .replace(
      "f_2D",
      "f_hallCode-1 f_advance f_unallocated f_seating-standard f_2D f_screen-galactic f_seating-lux f_kidsclub f_soholounge f_3D f_unknown f_2D",
    );
  const link =
    '<a class="date-card-link advance-link" href="/advance-bookings/galway-headford-road/"></a>';
  const result = await getImcMovies(
    12,
    "galway-headford-road",
    async (url) =>
      new Response(
        url.endsWith("/today/")
          ? today +
              link.replace(
                "advance-bookings/galway-headford-road",
                "advance-bookings/galway headford road",
              ) +
              link
          : advance,
      ),
  );
  expect(result.showings[1]?.dateTime.toISOString()).toBe(
    "2027-01-29T14:45:00.000Z",
  );
  expect(result.showings[1]?.showingAdditionalData).toEqual([
    "2D",
    "3D",
    "Galactic Screen",
    "Kids Club",
    "LUXX Seats",
    "Soho Lounge",
  ]);
  const overlap = advance
    .replaceAll("169273", "169272")
    .replace("Fri 29 January", "Mon 28 December");
  expect(
    (
      await getImcMovies(
        12,
        "galway-headford-road",
        async (url) =>
          new Response(
            url.endsWith("/today/")
              ? today + link
              : overlap.replace(
                  /class="times_button[^"]*"/,
                  'class="times_button f_2D"',
                ),
          ),
      )
    ).showings,
  ).toHaveLength(1);
  await expect(
    getImcMovies(
      12,
      "galway-headford-road",
      async (url) =>
        new Response(
          url.endsWith("/today/")
            ? today + link
            : advance.replace("169273", "169272"),
        ),
    ),
  ).rejects.toThrow("conflicting session");
  for (const href of [
    "https://evil.test/advance-bookings/galway-headford-road/",
    "/advance-bookings/athlone/",
    "/advance-bookings/galway-headford-road/?other=1",
  ]) {
    await expect(
      getImcMovies(
        12,
        "galway-headford-road",
        response(
          today + link.replace("/advance-bookings/galway-headford-road/", href),
        ),
      ),
    ).rejects.toThrow("invalid advance programme link");
  }
  for (const body of [
    advance.replace("Fri 29 January", "not a date"),
    advance.replace("Fri 29 January", "Thu 29 January"),
  ])
    await expect(
      getImcMovies(
        12,
        "galway-headford-road",
        async (url) =>
          new Response(url.endsWith("/today/") ? today + link : body),
      ),
    ).rejects.toThrow("advance performance date");
});

test("unavailable and empty IMC advance supplements preserve dated upserts only", async () => {
  for (const mode of ["empty", "challenge", "http", "timeout"]) {
    const result = await getImcMovies(
      12,
      "galway-headford-road",
      async (url) => {
        if (url.endsWith("/today/"))
          return new Response(
            imc() +
              '<a class="date-card-link advance-link" href="/advance-bookings/galway-headford-road"></a>',
          );
        if (mode === "timeout") throw new Error("timeout");
        return new Response(
          mode === "empty"
            ? '<div id="movie-results-container"></div>'
            : "challenge",
          { status: mode === "http" ? 503 : 200 },
        );
      },
    );
    expect(result.showings).toHaveLength(1);
    expect(result.completeCinemaPrograms).toBeUndefined();
  }
});

test("Arc rejects links to a different venue on the same ticketing service", async () => {
  for (const host of ["arcnavan.admit-one.eu", "moviesatswords.admit-one.eu"])
    await expect(
      getArcMovies(
        1,
        "cork",
        response(arc().replaceAll("gatecork.admit-one.eu", host)),
      ),
    ).rejects.toThrow("invalid film or performance");
});
