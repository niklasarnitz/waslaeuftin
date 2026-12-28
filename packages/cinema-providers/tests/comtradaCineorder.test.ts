import { expect, setSystemTime, spyOn, test } from "bun:test";

import { getComtradaCineOrderMovies } from "@waslaeuftin/cinema-providers/server";

const metadata = (backendUrl: string, centerShorty: string) => ({
  id: -1,
  backendUrl,
  centerShorty,
  centerId: "center",
  createdAt: new Date(),
  updatedAt: new Date(),
});

const withPages = async (
  pages: Record<string, string | Response>,
  run: () => Promise<void>,
) => {
  const request = spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const page = pages[url];
    if (page === undefined)
      throw new Error(`Unexpected programme request: ${url}`);
    return Promise.resolve(
      typeof page === "string" ? new Response(page) : page.clone(),
    );
  });
  try {
    await run();
  } finally {
    request.mockRestore();
  }
};

const embedded = (name: string, data: unknown) =>
  `<script>var ${name} = ${JSON.stringify(data)}; var unrelated = {};</script>`;

test("Kinopolis imports all film dates, including presales, with stable film IDs and Berlin time", async () => {
  const base = "https://www.kinopolis.de/vi";
  const film = (
    id: string,
    title: string,
    label: string,
    time: string,
  ) => `<body data-x-date="2027-12-31 22:00:00x">
    <h1>${title} / <span class="hl--sub">Original ${title}</span></h1>
    <div class="movie__specs-el"><span class="movie__specs-title">Produktionsjahr:</span>2003</div>
    <div class="movie__specs-el"><span class="movie__specs-title">Start:</span> 02.09.2004 | 1.&nbsp;Spielwoche</div>
    <div class="movie__specs-el"><span class="movie__specs-title">Dauer:</span>120 Minuten</div>
    <div data-performance-ids=[${id}]><div class="prog-nav__day">${label}</div><div class="prog-nav__price">ab 5,99 €</div></div>
    <div data-performance-id="${id}"><a class="prog2__time" href="/vi/programm/vorstellung/${id}">${time}</a>
      ${id === "s2" ? '<div class="buy__btn-in">ab <b>9,49</b> €<br>Tickets kaufen</div>' : ""}
      <div class="prog2__hall-num">Kino 7</div><div class="prog2__tech"><span class="tech__icon tech__3d">3D</span><a class="tech__icon tech__atmos"></a><a class="tech__icon tech__dbox"></a></div>
    </div></body>`;
  const listing = (id: string) =>
    `<script>centerid = 'center';</script><a href="/vi/filmdetail/title/${id}">Film</a>`;
  await withPages(
    {
      [`${base}/programm`]: listing("oldboy"),
      [`${base}/vorverkauf`]: listing("presale") + listing("oldboy"),
      [`${base}/filmdetail/title/oldboy`]: film(
        "s1",
        "Oldboy",
        "Morgen",
        "00:30",
      ),
      [`${base}/filmdetail/title/presale`]: film(
        "s2",
        "Presale",
        "Di. 29.02.",
        "19:45",
      ),
    },
    async () => {
      const result = await getComtradaCineOrderMovies(
        1474,
        metadata("https://ts.kinopolis.de", "rnz"),
      );
      expect(result.movies).toHaveLength(2);
      expect(result.movies[0]).toMatchObject({
        cinemaId: 1474,
        name: "Oldboy",
        providerFilmId: "oldboy",
        evidence: {
          productionYear: 2003,
          catalogReleaseDate: "2004-09-02",
          originalTitle: "Original Oldboy",
          runtimeMinutes: 120,
        },
      });
      expect(
        result.showings.map((s) => [
          s.providerFilmId,
          s.dateTime.toISOString(),
          s.bookingUrl,
        ]),
      ).toEqual([
        [
          "oldboy",
          "2027-12-31T23:30:00.000Z",
          `${base}/programm/vorstellung/s1`,
        ],
        [
          "presale",
          "2028-02-29T18:45:00.000Z",
          `${base}/programm/vorstellung/s2`,
        ],
      ]);
      expect(result.showings[1]?.showingAdditionalData).toContain(
        "Ticketpreis: ab 9,49 €",
      );
      expect(result.showings[0]?.showingAdditionalData).toEqual([
        "Kino 7",
        "3D",
        "ATMOS",
        "DBOX",
      ]);
    },
  );
});

const pmkino = () => ({
  cliData: { currentCinemaId: "cinema-a" },
  apiData: {
    cinemas: {
      items: {
        "cinema-a": {
          scope: {
            cinemaDataProvider: {
              shopCenterId: "center",
              shopUrl: "https://iframe.cineorder.forumcinemas.de/",
            },
          },
        },
      },
    },
    movies: {
      items: {
        "pk-a": {
          id: "film-a",
          title: 'Oldboy; {a "quote"}',
          origTitle: "올드보이",
          productionYear: 2003,
          length: 120,
          directors: [{ name: "Park Chan-wook" }],
        },
        "pk-variant": { id: "film-a", title: "Oldboy (OV)" },
      },
    },
    extraMovies: {
      items: {
        "pk-b": { id: "film-b", title: "Oldboy", productionYear: 2013 },
      },
    },
    performances: {
      items: {
        a: {
          id: "show-a",
          moviePk: "pk-a",
          cinema: "cinema-a",
          timeUtc: 1796148000000,
          theatreName: "Kino 2",
          attributes: [{ name: "OmU" }],
        },
        variant: {
          id: "show-variant",
          moviePk: "pk-variant",
          cinema: "cinema-a",
          timeUtc: 1796151600000,
        },
        b: {
          id: "show-b",
          moviePk: "pk-b",
          cinema: "cinema-a",
          timeUtc: 1796155200000,
        },
        foreign: {
          id: "show-other",
          moviePk: "missing",
          cinema: "cinema-other",
          timeUtc: 0,
        },
      },
    },
  },
});

test("Forum retains labelled cast and safe fallback media without treating member prices as public prices", async () => {
  const data = pmkino();
  const movie = data.apiData.movies.items["pk-a"];
  const enriched = {
    ...movie,
    actors: [null, { name: " Choi Min-sik " }, { name: "Choi Min-sik" }],
    description: "<p>A <b>story</b>.</p>",
    genres: ["Thriller"],
    fsk: 16,
    images: { poster: { url: "/poster.jpg" } },
    trailerURL: "https://www.youtube.com/watch?v=aHw4PuLCUIc",
  };
  await withPages(
    {
      "https://rastatt.forumcinemas.de/programmuebersicht/": embedded(
        "pmkinoFrontVars",
        {
          ...data,
          apiData: {
            ...data.apiData,
            movies: {
              items: { ...data.apiData.movies.items, "pk-a": enriched },
            },
            performances: {
              items: {
                ...data.apiData.performances.items,
                a: {
                  ...data.apiData.performances.items.a,
                  priceInfo: {
                    lowestCustomerCardPrice: { amount: 7.9, currency: "EUR" },
                  },
                  occupationPercent: 100,
                  limitations: { purchaseUntil: 1796155200000 },
                },
              },
            },
          },
        },
      ),
    },
    async () => {
      const result = await getComtradaCineOrderMovies(
        8,
        metadata("https://cineorder.forumcinemas.de", "fra"),
      );
      expect(result.movies[0]?.evidence).toMatchObject({
        cast: ["Choi Min-sik"],
        youtubeTrailerIds: ["aHw4PuLCUIc"],
      });
      expect(result.showings[0]?.evidence?.cast).toEqual(["Choi Min-sik"]);
      expect(result.movies[0]?.sourceMetadata?.fallback).toEqual({
        overview: "A story.",
        posterUrl: "https://rastatt.forumcinemas.de/poster.jpg",
        trailerUrl: "https://www.youtube.com/watch?v=aHw4PuLCUIc",
        genres: "Thriller",
        certification: "FSK 16",
      });
      expect(result.showings[0]?.sourceMetadata?.booking).toBeUndefined();
    },
  );
});

test("Forum joins presentation variants and extra films by source ID without importing another cinema", async () => {
  await withPages(
    {
      "https://rastatt.forumcinemas.de/programmuebersicht/": embedded(
        "pmkinoFrontVars",
        pmkino(),
      ),
    },
    async () => {
      const result = await getComtradaCineOrderMovies(
        8,
        metadata("https://cineorder.forumcinemas.de", "fra"),
      );
      expect(result.movies.map((m) => m.providerFilmId)).toEqual([
        "film-a",
        "film-b",
      ]);
      expect(result.movies[0]?.evidence).toEqual({
        productionYear: 2003,
        originalTitle: "올드보이",
        runtimeMinutes: 120,
        director: "Park Chan-wook",
      });
      expect(result.showings.map((s) => s.providerFilmId)).toEqual([
        "film-a",
        "film-a",
        "film-b",
      ]);
      expect(result.showings[0]?.dateTime.toISOString()).toBe(
        "2026-12-01T18:00:00.000Z",
      );
      expect(result.showings[0]?.bookingUrl).toBe(
        "https://iframe.cineorder.forumcinemas.de/landingpage?center=center&language=DE&page=seatingplan&performance=show-a",
      );
      expect(result.showings[0]?.showingAdditionalData).toEqual([
        "Kino 2",
        "OmU",
      ]);
    },
  );
});

test.each([
  [
    "Der Herr der Ringe - Die Gefährten extended - Poster",
    "extended",
    "Der Herr der Ringe - Die Gefährten",
  ],
  [
    "Der Herr der Ringe - Die Gefährten - Poster",
    undefined,
    "Der Herr der Ringe - Die Gefährten",
  ],
  [
    "Another Film extended - Poster",
    undefined,
    "Der Herr der Ringe - Die Gefährten",
  ],
  [
    "Lord of the Rings - The Fellowship of the Ring ext. - Poster",
    "extended",
    "The Lord of the Rings: The Fellowship of the Ring",
  ],
  [
    "Lord of the Rings - The Two Towers ext. - Poster",
    undefined,
    "The Lord of the Rings: The Fellowship of the Ring",
  ],
  [
    "Lord of the Rings ext. - Poster",
    undefined,
    "The Lord of the Rings: The Fellowship of the Ring",
  ],
] as const)(
  "Filmpalast preserves cut evidence from its own film poster: %s",
  async (posterAlt, edition, title) => {
    const data = pmkino();
    const record = {
      id: "film-a",
      title,
      origTitle: "The Lord of the Rings: The Fellowship of the Ring",
      productionYear: 2000,
      length: 227,
      directors: [],
      images: { poster: { alt: posterAlt } },
    };
    data.apiData.movies.items["pk-a"] = record;
    await withPages(
      {
        "https://filmpalast.net/programmuebersicht/": embedded(
          "pmkinoFrontVars",
          data,
        ),
      },
      async () => {
        const result = await getComtradaCineOrderMovies(
          22,
          metadata("https://cineorder.filmpalast.net", "zkm"),
        );
        expect(result.movies[0]?.evidence?.edition).toBe(edition);
        expect(result.showings[0]?.evidence?.edition).toBe(edition);
        expect(result.movies[0]?.sourceMetadata?.posterAlt).toBe(posterAlt);
        expect(result.movies[0]?.evidence?.runtimeMinutes).toBe(227);
      },
    );
  },
);

test("Forum preserves production year separately from its local theatrical date and restores French articles", async () => {
  const data = pmkino();
  Object.assign(data.apiData.movies.items["pk-a"], {
    title: "Edmund und Luzie - Winterabenteuer",
    origTitle: "Hiver d'Edmond et Lucy, L'",
    productionYear: 2026,
    startingDate: "2026-10-22",
    length: 45,
    directors: [{ name: "François Narboux" }],
  });
  Object.assign(data.apiData.extraMovies.items["pk-b"], {
    title: "Vaiana",
    origTitle: "Moana",
    productionYear: 2002,
    startingDate: "2026-07-09",
    length: 115,
    directors: [{ name: "Thomas Kail" }],
  });
  await withPages(
    {
      "https://rastatt.forumcinemas.de/programmuebersicht/": embedded(
        "pmkinoFrontVars",
        data,
      ),
    },
    async () => {
      const result = await getComtradaCineOrderMovies(
        8,
        metadata("https://cineorder.forumcinemas.de", "fra"),
      );
      expect(result.movies[0]?.evidence).toMatchObject({
        originalTitle: "L'Hiver d'Edmond et Lucy",
        productionYear: 2026,
        germanTheatricalReleaseDate: "2026-10-22",
        director: "François Narboux",
        runtimeMinutes: 45,
      });
      expect(result.movies[1]?.evidence).toMatchObject({
        productionYear: 2002,
        germanTheatricalReleaseDate: "2026-07-09",
      });
      expect(result.showings[0]?.evidence).toEqual(result.movies[0]?.evidence);
      expect(result.showings[2]?.evidence).toEqual(result.movies[1]?.evidence);
    },
  );
});

test("Filmpalast omits unreliable production years and restores catalog-sorted original titles", async () => {
  const data = pmkino();
  data.apiData.movies.items["pk-a"] = {
    id: "film-a",
    title: "Die Odyssee",
    origTitle: "Odyssey, The",
    productionYear: 2026,
    length: 172,
    directors: [{ name: "Christopher Nolan" }],
  };
  data.apiData.extraMovies.items["pk-b"] = {
    id: "film-b",
    title: "Emil und die Detektive",
    productionYear: 1999,
  };
  await withPages(
    {
      "https://filmpalast.net/programmuebersicht/": embedded(
        "pmkinoFrontVars",
        data,
      ),
    },
    async () => {
      const result = await getComtradaCineOrderMovies(
        8,
        metadata("https://cineorder.filmpalast.net", "zkm"),
      );
      expect(result.movies[0]?.evidence).toEqual({
        originalTitle: "The Odyssey",
        director: "Christopher Nolan",
        runtimeMinutes: 172,
        productionYear: undefined,
      });
      expect(result.movies[1]?.evidence?.productionYear).toBeUndefined();
      expect(result.showings.map((showing) => showing.evidence)).toEqual([
        result.movies[0]?.evidence,
        result.movies[0]?.evidence,
        result.movies[1]?.evidence,
      ]);
    },
  );
});

test.each([
  ["https://www.youtube.com/watch?v=qU-7KUMw-tk", ["qU-7KUMw-tk"]],
  ["https://youtu.be/qU-7KUMw-tk?t=10", ["qU-7KUMw-tk"]],
  ["https://www.youtube.com/embed/qU-7KUMw-tk", ["qU-7KUMw-tk"]],
  ["https://youtube.com.evil.example/watch?v=qU-7KUMw-tk", undefined],
  ["https://example.com/watch?v=qU-7KUMw-tk", undefined],
  ["http://www.youtube.com/watch?v=qU-7KUMw-tk", undefined],
  ["https://www.youtube.com/watch?v=invalid", undefined],
  ["https://www.youtube.com/channel/qU-7KUMw-tk", undefined],
  ["not a URL", undefined],
] as const)(
  "Filmpalast preserves only its own valid YouTube trailer identity: %s",
  async (trailerURL, expected) => {
    const data = pmkino();
    Object.assign(data.apiData.movies.items["pk-a"], {
      title: "Digger",
      origTitle: "Digger",
      length: 106,
      directors: [{ name: "Alejandro G. Iñárritu" }],
      trailerURL,
    });
    await withPages(
      {
        "https://filmpalast.net/programmuebersicht/": embedded(
          "pmkinoFrontVars",
          data,
        ),
      },
      async () => {
        const result = await getComtradaCineOrderMovies(
          8,
          metadata("https://cineorder.filmpalast.net", "zkm"),
        );
        expect(result.movies[0]?.evidence?.youtubeTrailerIds).toEqual(expected);
        if (!trailerURL.startsWith("https://")) {
          expect(result.movies[0]?.sourceMetadata?.fallback).toMatchObject({
            trailerUrl: undefined,
          });
        }
        expect(result.movies[0]?.evidence?.runtimeMinutes).toBe(106);
        expect(result.showings[0]?.evidence).toEqual(
          result.movies[0]?.evidence,
        );
        expect(result.movies[1]?.evidence?.youtubeTrailerIds).toBeUndefined();
      },
    );
  },
);

test("Gernsbach normalizes singleton and array screenings, preserves individual booking links and omits unknown evidence", async () => {
  const booking = (id: string) =>
    `https://iframe.cineorder.kinocentergernsbach.de/landingpage?center=center&FilmID=film-source&performance=${id}`;
  const screening = (datum: string, zeit: string, id: string) => ({
    datum,
    zeit,
    link_desktop: booking(id),
    link_fixticket: booking("wrong-first-show"),
    saal_bezeichnung: "Kino 1",
  });
  const data = {
    filme: {
      film_42: {
        filmfakten: {
          idf: "42",
          titel: "Rocky",
          director: "John G. Avildsen",
          laufzeit: "119",
          Versionsmarker: {},
          KinoStart_D: "1977-08-25",
          KinoStart_hier: "2026-12-01",
          inhalt: "<p>A boxer.</p>",
          fsk: "12",
          AudioDescription: "1",
        },
        vorstellungen: {
          vorstellungen_fakten: {
            DolbySiebenEins: "1",
            GretaStarks: "1",
            DolbyAtmos: {},
            DBox: "1",
            ClosedCaption: "1",
            imax: "0",
          },
          termine: {
            "datum_2026-12-01": screening("2026-12-01", "19:15", "winter"),
            "datum_2027-07-02": [
              screening("2027-07-02", "17:15", "summer-a"),
              screening("2027-07-02", "19:30", "summer-b"),
            ],
          },
        },
      },
    },
  };
  await withPages(
    {
      "https://www.kinocentergernsbach.de/programm?filter=all": embedded(
        "programm",
        data,
      ),
    },
    async () => {
      const result = await getComtradaCineOrderMovies(
        43,
        metadata("https://cineorder.kinocentergernsbach.de", "kcgernsbach"),
      );
      expect(result.movies[0]?.evidence).toEqual({
        director: "John G. Avildsen",
        runtimeMinutes: 119,
        germanTheatricalReleaseDate: "1977-08-25",
      });
      expect(result.movies[0]?.sourceMetadata?.fallback).toEqual({
        overview: "A boxer.",
        certification: "FSK 12",
      });
      expect(
        result.showings.map((s) => [s.dateTime.toISOString(), s.bookingUrl]),
      ).toEqual([
        ["2026-12-01T18:15:00.000Z", booking("winter")],
        ["2027-07-02T15:15:00.000Z", booking("summer-a")],
        ["2027-07-02T17:30:00.000Z", booking("summer-b")],
      ]);
      expect(result.showings[2]?.showingAdditionalData).toEqual([
        "Kino 1",
        "Dolby 7.1",
        "Greta & Starks",
        "D-BOX",
        "Closed Caption",
      ]);
    },
  );
});

test("Scala and Weil follow rolling seven-day windows on Mondays, other weekdays and across Berlin DST", async () => {
  const cases = [
    {
      now: "2026-11-02T12:00:00Z",
      nextDay: "09.11.2026",
      nextStart: "2026-11-08T23:00:00Z",
      screening: "2026-11-09T18:45:00.000Z",
    },
    {
      // Still Monday in UTC, but Tuesday on the cinema's website.
      now: "2026-11-02T23:30:00Z",
      nextDay: "10.11.2026",
      nextStart: "2026-11-09T23:00:00Z",
      screening: "2026-11-10T18:45:00.000Z",
    },
    {
      // Seven local days span only 167 hours when the clocks go forward.
      now: "2027-03-28T00:30:00Z",
      nextDay: "04.04.2027",
      nextStart: "2027-04-03T22:00:00Z",
      screening: "2027-04-04T17:45:00.000Z",
    },
  ];
  const cinemas = [
    {
      host: "www.scala-tuttlingen.de",
      shorty: "scala",
      centerId: "32000000014XOOPIXC",
    },
    {
      host: "www.kino-weil.de",
      shorty: "weil",
      centerId: "FB000000014DJZGDJE",
    },
  ];
  try {
    for (const cinema of cinemas) {
      const host = cinema.host.replace(/^www\./, "");
      const base = `https://${cinema.host}/tickets/`;
      const page = (date: string, session: string, nextUrl?: string) => `
        <div class="program-table-wrapper"><table>
          <tr class="header-row"><th><div class="program-table-row"><div>${date}</div></div></th></tr>
          <tr><td><h4><a href="/film/film/11111111-1111-4111-8111-111111111111/">Film</a></h4></td>
            <td><div class="program-table-row"><div><a class="schedule-link"
              href="https://iframe.cineorder.${host}/landingpage?center=${cinema.centerId}&performance=${session}">19:45</a></div></div></td></tr>
        </table></div>
        <div class="program-table-navbar"><a href="/tickets/">Heute</a>${nextUrl ? `<a href="${nextUrl}">Nächste Woche</a>` : ""}</div>`;
      for (const scenario of cases) {
        setSystemTime(new Date(scenario.now));
        const nextUrl = `${base}?filterStart=${Date.parse(scenario.nextStart) / 1000}`;
        await withPages(
          {
            [base]: page("Heute", "current", nextUrl),
            [nextUrl]: page(scenario.nextDay, "next"),
          },
          async () => {
            const result = await getComtradaCineOrderMovies(2951, {
              ...metadata(`https://cineorder.${host}`, cinema.shorty),
              centerId: cinema.centerId,
            });
            expect(
              result.showings.map((showing) => showing.providerSessionId),
            ).toEqual(["current", "next"]);
            expect(result.showings[1]?.dateTime.toISOString()).toBe(
              scenario.screening,
            );
          },
        );
      }
    }
  } finally {
    setSystemTime();
  }
});

test("Scala keeps unlabelled days, inactive presales and badges across overlapping weeks", async () => {
  const base = "https://www.scala-tuttlingen.de/tickets/";
  const next = `${base}?filterStart=1798930800`;
  const centerId = "32000000014XOOPIXC";
  const load = () =>
    getComtradaCineOrderMovies(2951, {
      ...metadata("https://cineorder.scala-tuttlingen.de", "scala"),
      centerId,
    });
  const page = (
    dates: string[],
    offset: number,
  ) => `<div class="program-table-wrapper"><table>
    <tr class="header-row"><th><div class="program-table-row">${dates.map((d) => `<div>${d}</div>`).join("")}</div></th></tr>
    <tr><td><h4><a href="/film/chopin/11111111-1111-4111-8111-111111111111/">Chopin</a></h4></td>
    <td><div class="program-table-title">OmU</div><div class="program-table-row">
    ${"<div></div>".repeat(offset)}
    <div><a class="schedule-link" href="https://iframe.cineorder.scala-tuttlingen.de/landingpage?center=${centerId}&performance=show"><span class="schedule-row"><span class="schedule-badge">3D</span>20:00</span></a></div>
    <div><a class="schedule-link inactive"><span class="schedule-badge">2D</span>13:20</a></div>
    </div></td></tr></table></div>`;
  const first = page(
    [
      "Heute",
      "Morgen",
      "29.12.",
      "30.12.",
      "31.12.",
      "01.01.27",
      "02.01.27",
      "03.01.27",
    ],
    8,
  );
  try {
    setSystemTime(new Date("2026-12-27T12:00:00Z"));
    await withPages(
      {
        [base]:
          first +
          `<div class="program-table-navbar"><a href="${next}">Weiter</a></div>`,
        [next]: page(["03.01.27", "04.01.27", "05.01.27"], 1),
      },
      async () => {
        const { showings } = await load();
        expect(
          showings.map((s) => [
            s.dateTime.toISOString(),
            s.showingAdditionalData,
          ]),
        ).toEqual([
          ["2027-01-04T19:00:00.000Z", ["OmU", "3D"]],
          ["2027-01-05T12:20:00.000Z", ["OmU", "2D"]],
        ]);
        expect(showings[1]?.bookingUrl).toBeNull();
      },
    );
    for (const invalid of [
      first.replace("<div></div>", ""),
      first.replace("schedule-link inactive", "schedule-link"),
      first.replace("20:00", "20:00 21:00"),
    ]) {
      await withPages({ [base]: invalid }, async () => {
        const result = await load().catch((error: unknown) => error);
        expect(result).toBeInstanceOf(Error);
      });
    }
  } finally {
    setSystemTime();
  }
});

test("blocked, malformed, empty and wrong-cinema programmes fail instead of returning a successful empty catalog", async () => {
  const url = "https://rastatt.forumcinemas.de/programmuebersicht/";
  const wrongCinema = pmkino();
  wrongCinema.cliData.currentCinemaId = "other";
  const data = pmkino();
  const empty = {
    ...data,
    apiData: { ...data.apiData, performances: { items: {} } },
  };
  for (const page of [
    new Response("Blocked", { status: 403 }),
    "<html>Maintenance</html>",
    embedded("pmkinoFrontVars", empty),
    embedded("pmkinoFrontVars", wrongCinema),
  ]) {
    await withPages({ [url]: page }, async () => {
      const result = await getComtradaCineOrderMovies(
        8,
        metadata("https://cineorder.forumcinemas.de", "fra"),
      ).catch((error: unknown) => error);
      expect(result).toBeInstanceOf(Error);
    });
  }
});
