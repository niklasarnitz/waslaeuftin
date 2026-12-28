/* eslint-disable @typescript-eslint/require-await -- HTTP fixture doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { expect, test } from "bun:test";

import { getNordiskFilmMovies } from "@waslaeuftin/cinema-providers/internal/providers/nordisk-film/getNordiskFilmMovies";

type Request = NonNullable<Parameters<typeof getNordiskFilmMovies>[2]>;
const UUID = "2bb5bed8-a3f6-43ef-b048-84dfc53b724f";
const settings = (city = "aarhus", front = false, id = "106415") =>
  `<select><option data-machine-name="${city}"></option></select>
  <script data-drupal-selector="drupal-settings-json">${JSON.stringify({
    path: {
      currentQuery: { city },
      currentLanguage: "da",
      currentPathIsAdmin: false,
      isFront: front,
      currentPath: `node/${id}`,
    },
  })}</script>`;
const listing = (city = "aarhus") =>
  `${settings(city, true)}<a href="/film/avengers-doomsday?city=${city}">Film</a>
  <a href="/film/avengers-doomsday?city=${city}#buy-btn">Buy</a>`;
const slot = (
  venue = "925",
  date = "2090-01-02",
  time = "10.15",
  uuid = UUID,
) => `<div class="cinema-shows-wrapper" data-cinema-nid="${venue}">
  <div class="slide__content"><time datetime="${date}">Tir, 2/1</time>
  <a href="https://www.nfbio.dk/screening/${venue}/${uuid}" class="movies-screenings-button-link">
    <div class="room">Bio 8</div><div class="time"><div>${time}</div></div>
    <div class="version">4DX 2D, Eng. tale, Infinity Vision</div>
  </a></div></div>`;
const film = (slots = slot(), city = "aarhus", id = "106415") =>
  `${settings(city, false, id)}<article class="node--type-movie"><h1>Avengers: Doomsday &amp; more</h1>
  <div id="program-wrapper">${slots}</div></article>`;
const fixture =
  (home = listing(), detail = film(), status = 200): Request =>
  async (url) => ({
    status,
    text: async () => (new URL(url).pathname === "/" ? home : detail),
  });

test("NordiskFilm reads city HTML and native IDs, isolates venue, deduplicates and never claims completeness", async () => {
  const calls: string[] = [];
  const request = fixture(listing(), film(slot() + slot() + slot("938")));
  const cities: NonNullable<Parameters<typeof getNordiskFilmMovies>[3]> =
    new Map();
  const result = await getNordiskFilmMovies(
    900,
    "aarhus:925",
    async (url, init) => {
      calls.push(url);
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return request(url, init);
    },
    cities,
  );
  const second = await getNordiskFilmMovies(
    901,
    "aarhus:938",
    async () => {
      throw new Error("Unexpected second city fetch");
    },
    cities,
  );
  expect(second.showings).toMatchObject([
    { cinemaId: 901, providerSessionId: `938:${UUID}` },
  ]);
  expect(second.movies[0]?.cinemaId).toBe(901);
  expect(calls).toEqual([
    "https://www.nfbio.dk/?city=aarhus",
    "https://www.nfbio.dk/film/avengers-doomsday?city=aarhus",
  ]);
  expect(result.provider).toBe("NordiskFilm");
  expect(result.fetchedCinemaIds).toEqual([900]);
  expect(result.completeCinemaPrograms).toBeUndefined();
  expect(result.movies).toHaveLength(1);
  expect(result.movies[0]).toMatchObject({
    cinemaId: 900,
    providerFilmId: "106415",
    name: "Avengers: Doomsday & more",
  });
  expect(result.showings).toHaveLength(1);
  expect(result.showings[0]).toMatchObject({
    provider: "NordiskFilm",
    providerFilmId: "106415",
    providerSessionId: `925:${UUID}`,
    bookingUrl: `https://www.nfbio.dk/screening/925/${UUID}`,
    showingAdditionalData: ["Bio 8", "4DX 2D", "Eng. tale", "Infinity Vision"],
    sourceMetadata: {
      city: "aarhus",
      venueId: "925",
      timezone: "Europe/Copenhagen",
    },
  });
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    "2090-01-02T09:15:00.000Z",
  );
});

test("duplicate event and ordinary carousels retain the richer explicit tags", async () => {
  const ordinary = slot();
  const event = slot().replace(
    "Infinity Vision",
    "Infinity Vision, Arrangement",
  );
  for (const slots of [event + ordinary, ordinary + event]) {
    const result = await getNordiskFilmMovies(
      1,
      "aarhus:925",
      fixture(listing(), film(slots)),
    );
    expect(result.showings).toHaveLength(1);
    expect(result.showings[0]?.showingAdditionalData).toEqual([
      "Bio 8",
      "4DX 2D",
      "Eng. tale",
      "Infinity Vision",
      "Arrangement",
    ]);
  }
});

test("an explicitly empty version for a surprise screening does not invent language or format", async () => {
  const result = await getNordiskFilmMovies(
    1,
    "aarhus:925",
    fixture(
      listing(),
      film(slot().replace("4DX 2D, Eng. tale, Infinity Vision", "")),
    ),
  );
  expect(result.showings[0]?.showingAdditionalData).toEqual(["Bio 8"]);
});

test("Copenhagen summer time and a second city's venue are independent of host timezone", async () => {
  const result = await getNordiskFilmMovies(
    901,
    "odense:930",
    fixture(listing("odense"), film(slot("930", "2090-07-02"), "odense")),
  );
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    "2090-07-02T08:15:00.000Z",
  );
  expect(result.showings[0]?.providerSessionId).toBe(`930:${UUID}`);
});

test("unsafe configuration is rejected before any HTTP", async () => {
  let calls = 0;
  const request: Request = async () => {
    calls++;
    throw new Error("must not fetch");
  };
  for (const mapping of [
    "",
    "aarhus",
    "aarhus:0",
    "aarhus:0925",
    "Aarhus:925",
    "../:925",
    "aarhus:925?x",
    "aarhus:9007199254740992",
  ])
    await expect(getNordiskFilmMovies(1, mapping, request)).rejects.toThrow(
      "configuration",
    );
  for (const id of [0, -1, 1.2, NaN, Infinity])
    await expect(
      getNordiskFilmMovies(id, "aarhus:925", request),
    ).rejects.toThrow("configuration");
  expect(calls).toBe(0);
});

test("challenges, HTTP failures, redirects, wrong city and empty programmes fail closed", async () => {
  for (const status of [301, 403, 429, 500])
    await expect(
      getNordiskFilmMovies(1, "aarhus:925", fixture("", "", status)),
    ).rejects.toThrow(`HTTP ${status}`);
  for (const home of [
    "",
    "<html>challenge</html>",
    listing("odense"),
    settings("aarhus", true),
    listing() + settings("aarhus", true),
  ])
    await expect(
      getNordiskFilmMovies(1, "aarhus:925", fixture(home)),
    ).rejects.toThrow();
  for (const detail of [
    "",
    film(""),
    film(slot("938")),
    film(slot(), "odense"),
    film().replace("<h1>", "<h2>"),
    film().replace("node/106415", "node/no-id"),
  ])
    await expect(
      getNordiskFilmMovies(1, "aarhus:925", fixture(listing(), detail)),
    ).rejects.toThrow();
  await expect(
    getNordiskFilmMovies(1, "aarhus:925", async () => {
      throw new Error("timeout");
    }),
  ).rejects.toThrow("timeout");
});

test("unsafe film URLs and unbounded discovery never reach detail fetches", async () => {
  const urls = [
    "https://evil.example/film/foo?city=aarhus",
    "https://www.nfbio.dk@evil.example/film/foo?city=aarhus",
    "/film/foo?city=odense",
    "/film/foo?city=aarhus&city=odense",
    "/film/foo?city=aarhus&extra=1",
  ];
  for (const url of urls)
    await expect(
      getNordiskFilmMovies(
        1,
        "aarhus:925",
        fixture(`${settings("aarhus", true)}<a href="${url}"></a>`),
      ),
    ).rejects.toThrow("film URL");
  let calls = 0;
  const request = fixture(
    settings("aarhus", true) +
      Array.from(
        { length: 65 },
        (_, i) => `<a href="/film/film-${i}?city=aarhus"></a>`,
      ).join(""),
  );
  await expect(
    getNordiskFilmMovies(1, "aarhus:925", async (url, init) => {
      calls++;
      return request(url, init);
    }),
  ).rejects.toThrow("unbounded");
  expect(calls).toBe(1);
});

test("malformed, conflicting, ambiguous or cross-venue sessions reject the entire catalog", async () => {
  const broken = [
    slot().replace(`screening/925/${UUID}`, `screening/938/${UUID}`),
    slot().replace(
      "https://www.nfbio.dk/screening",
      "https://evil.example/screening",
    ),
    slot().replace(UUID, "not-a-uuid"),
    slot().replace(`${UUID}"`, `${UUID}?x=1"`),
    slot().replace('datetime="2090-01-02"', 'datetime="2090-02-30"'),
    slot().replace("10.15", "25.15"),
    slot().replace("Bio 8", ""),
    slot().replace('class="version"', 'class="unknown"'),
    slot().replace('<time datetime="2090-01-02">Tir, 2/1</time>', ""),
    slot() + slot().replace("10.15", "11.15"),
    slot() + slot().replace("Bio 8", "Bio 2"),
    slot() + slot().replace("Eng. tale", "Dansk tale"),
    slot("925", "2090-03-26", "02.30"),
    slot("925", "2090-10-29", "02.30"),
  ];
  for (const slots of broken)
    await expect(
      getNordiskFilmMovies(1, "aarhus:925", fixture(listing(), film(slots))),
    ).rejects.toThrow();
});

test("past screenings do not survive and a later failed film discards all successes", async () => {
  const result = await getNordiskFilmMovies(
    1,
    "aarhus:925",
    fixture(
      listing(),
      film(
        slot() +
          slot(
            "925",
            "2000-01-02",
            "10.15",
            "288d9d41-7508-478f-a2c0-1a5cf34998ef",
          ),
      ),
    ),
  );
  expect(result.showings).toHaveLength(1);
  await expect(
    getNordiskFilmMovies(
      1,
      "aarhus:925",
      fixture(listing(), film(slot("925", "2000-01-02"))),
    ),
  ).rejects.toThrow("empty venue");
  let calls = 0;
  const request = fixture(listing() + '<a href="/film/other?city=aarhus"></a>');
  await expect(
    getNordiskFilmMovies(1, "aarhus:925", async (url, init) => {
      calls++;
      if (calls === 3) throw new Error("second film failed");
      return request(url, init);
    }),
  ).rejects.toThrow("second film failed");
  expect(calls).toBe(3);
});

test.skipIf(process.env.RUN_LIVE_PROVIDER_TESTS !== "1")(
  "live NordiskFilm direct HTML catalogs in Aarhus, Odense and Copenhagen",
  async () => {
    for (const [id, mapping] of [
      [99001, "aarhus:925"],
      [99002, "odense:930"],
      [99003, "storkobenhavn:939"],
    ] as const) {
      let requests = 0;
      const result = await getNordiskFilmMovies(
        id,
        mapping,
        async (url, init) => {
          requests++;
          return fetch(url, init);
        },
      );
      expect(result.showings.length).toBeGreaterThan(0);
      expect(result.completeCinemaPrograms).toBeUndefined();
      expect(
        result.showings.every((showing) =>
          showing.providerSessionId?.startsWith(`${mapping.split(":")[1]}:`),
        ),
      ).toBe(true);
      console.info("NordiskFilm live", mapping, {
        requests,
        movies: result.movies.length,
        showings: result.showings.length,
        first: result.showings[0],
      });
    }
  },
  300_000,
);
