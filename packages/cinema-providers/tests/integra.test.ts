/* eslint-disable @typescript-eslint/require-await -- HTTP fixture doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { expect, test } from "bun:test";
import moment from "moment-timezone";

import { getIntegraMovies } from "@waslaeuftin/cinema-providers/internal/providers/integra/getIntegraMovies";

const getMovieHouseMovies = getIntegraMovies.bind(null, "MovieHouse");
type Request = NonNullable<Parameters<typeof getMovieHouseMovies>[2]>;
const day = (n = 0) =>
  moment.tz("Europe/Copenhagen").add(n, "days").format("YYYY-MM-DD");
const card = (
  buttons: string,
  id = "9148",
  name = "Angry Birds &amp; Friends",
) => `
  <div class="film-wrap-item"><h5>${name}</h5>
    <a class="filmLink" href="/movie_details/${id}_date=all_dage"><img data-src="/poster.jpg"></a>
    <div class="filmtimes">${buttons}</div>
  </div>`;
const button = (id = "59629", time = "10:45") => `
  <a href="/order_movie_ticket/${id}?source=web&amp;lang=da"><button class="btn-filmtime" data-hall-name="Screen 5"><span>Hall</span>${time}</button></a>`;
const page = (
  date: string,
  cards = card(button()),
  dates = [day(), day(1), day(90)],
) => `
  ${dates.map((d) => `<a data-is-all-days="false" data-is-date="${d}"></a>`).join("")}
  <input id="currentDateControl" value="${date}"><input id="currentChoosenCategory" value="0">
  <div id="movieListByShowTime"><input name="TotalMoviesCount" value="1">
    <div class="timeonside">${cards}</div>
  </div>`;
const fixture =
  (change: (html: string, date: string) => string = (html) => html): Request =>
  async (url) => {
    const date = url.endsWith("/") ? day() : url.slice(-10);
    const buttons =
      date === day()
        ? `<a href="/movie_details/9148_date=${day(1)}"><button class="btn-filmtime">Fra ${day(1)}</button></a>`
        : button(date === day(1) ? "59629" : "56113");
    return {
      status: 200,
      text: async () => change(page(date, card(buttons)), date),
    };
  };

test("MovieHouse follows sparse advertised future dates, native IDs, and preserves booking query", async () => {
  const calls: string[] = [];
  const result = await getMovieHouseMovies(
    901,
    "hellerup",
    async (url, init) => {
      calls.push(url);
      expect(init?.redirect).toBe("error");
      return fixture()(url, init);
    },
  );
  expect(calls).toEqual([
    "https://hellerup.moviehouse.dk/",
    `https://hellerup.moviehouse.dk/next_day_programme_date/${day(1)}`,
    `https://hellerup.moviehouse.dk/next_day_programme_date/${day(90)}`,
  ]);
  expect(result.provider).toBe("MovieHouse");
  expect(result.fetchedCinemaIds).toEqual([901]);
  expect(result.movies).toHaveLength(1);
  expect(result.movies[0]).toMatchObject({
    name: "Angry Birds & Friends",
    providerFilmId: "9148",
  });
  expect(result.showings).toHaveLength(2);
  expect(result.showings[0]).toMatchObject({
    providerSessionId: "hellerup:59629",
    providerFilmId: "9148",
    bookingUrl:
      "https://hellerup.moviehouse.dk/order_movie_ticket/59629?source=web&lang=da",
    showingAdditionalData: ["Screen 5"],
  });
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    moment.tz(`${day(1)}T10:45:00`, "Europe/Copenhagen").toISOString(),
  );
  // Today's page only promotes later dates, so it withdraws nothing.
  const midnight = (n: number) =>
    moment.tz(day(n), "Europe/Copenhagen").toDate();
  expect(result.completeCinemaPrograms).toEqual([
    { cinemaId: 901, from: midnight(1), to: midnight(2) },
    { cinemaId: 901, from: midnight(90), to: midnight(91) },
  ]);
});

test("independent Integra venues keep their own hosts and local session IDs", async () => {
  for (const slug of ["parkbio", "kino-kalundborg"]) {
    const result = await getIntegraMovies("Integra", 902, slug, fixture());
    expect(result.provider).toBe("Integra");
    expect(result.movies[0]?.provider).toBe("Integra");
    expect(result.showings[0]).toMatchObject({
      provider: "Integra",
      providerSessionId: `${slug}:59629`,
      bookingUrl: `https://www.${slug}.dk/order_movie_ticket/59629?source=web&lang=da`,
    });
    await expect(getMovieHouseMovies(902, slug, fixture())).rejects.toThrow(
      "configuration",
    );
  }
  await expect(
    getIntegraMovies("Integra", 902, "hellerup", fixture()),
  ).rejects.toThrow("configuration");
});

test("Integra reads dated cards instead of homepage promos and keeps separate subtitle editions", async () => {
  const result = await getIntegraMovies(
    "Integra",
    903,
    "formatbio",
    async (url) => ({
      status: 200,
      text: async () =>
        url.endsWith("/")
          ? page(day(), card(button("99")), [day(), day(2)])
          : url.endsWith(day())
            ? page(day(), card(button("42")))
            : page(
                day(2),
                card(button("43")) +
                  card(button("44"), "9149", "Angry Birds - Dk undertekster"),
              ),
    }),
  );
  expect(result.showings.map((s) => s.providerSessionId)).toEqual([
    "formatbio:42",
    "formatbio:43",
    "formatbio:44",
  ]);
  expect(result.movies.map((m) => m.providerFilmId)).toEqual(["9148", "9149"]);
});

test("a homepage that skips a closed day still yields its advertised programme", async () => {
  for (const [provider, slug] of [
    ["MovieHouse", "hellerup"],
    ["Integra", "formatbio"],
  ] as const) {
    const programme =
      (homeDate: string, dates: string[]): Request =>
      async (url) => {
        const date = url.slice(-10);
        const promo = `<a href="/movie_details/9148_date=${day(1)}"><button class="btn-filmtime">Fra ${day(1)}</button></a>`;
        return {
          status: 200,
          text: async () =>
            url.endsWith("/")
              ? page(homeDate, card(promo), dates)
              : page(date, card(button(date === day(1) ? "61" : "62")), dates),
        };
      };
    const result = await getIntegraMovies(
      provider,
      906,
      slug,
      programme(day(1), [day(1), day(2)]),
    );
    expect(
      result.showings.map((s) => [s.providerSessionId, s.dateTime]),
    ).toEqual([
      [
        `${slug}:61`,
        moment.tz(`${day(1)}T10:45:00`, "Europe/Copenhagen").toDate(),
      ],
      [
        `${slug}:62`,
        moment.tz(`${day(2)}T10:45:00`, "Europe/Copenhagen").toDate(),
      ],
    ]);
    for (const homeDate of [day(-1), day(3)])
      await expect(
        getIntegraMovies(
          provider,
          906,
          slug,
          programme(homeDate, [day(1), day(2)]),
        ),
      ).rejects.toThrow("homepage date");
  }
});

test("Holstebro uses the side-by-side layout, native host and inline room", async () => {
  const result = await getIntegraMovies(
    "Integra",
    904,
    "holstebro",
    fixture((html) =>
      html
        .replace("timeonside", "sidebyside")
        .replace("_date=all_dage", "")
        .replace("filmtimes", "row")
        .replace("<span>Hall</span>", "<span> Sal 2 </span>"),
    ),
  );
  expect(result.showings[0]).toMatchObject({
    bookingUrl:
      "https://holstebro.bigbio.dk/order_movie_ticket/59629?source=web&lang=da",
    showingAdditionalData: ["Sal 2"],
  });
});

test("legacy Integra joins the date selector year and excludes non-film tickets", async () => {
  const year = moment.tz("Europe/Copenhagen").year() + 1;
  const html = `<div id="dateList"><a onclick="location.href='NextDaysProgramme.aspx?offset=0&amp;date=${year}0103'">3. januar</a></div>
    <section class="programmeList"><header><h1>3. januar</h1></header>
    <article class="four columns"><h2>Film</h2><a href="MovieDetails.aspx?movieId=12"></a>
      <span><input value="19:30" onclick="location.href='OrderMovieTicket.aspx?showId=87'"></span>
      <span><input value="17:00" onclick="location.href='OrderMovieTicket.aspx?showId=88'"><span class="kategoriMark">K</span></span>
    </article></section>`;
  const result = await getIntegraMovies(
    "Integra",
    905,
    "basbio",
    async (url) => {
      expect(url).toBe("https://www.basbio.dk/NextDaysProgramme.aspx?offset=0");
      return { status: 200, text: async () => html };
    },
  );
  expect(result.showings).toHaveLength(1);
  expect(result.showings[0]).toMatchObject({
    providerFilmId: "12",
    providerSessionId: "basbio:87",
    dateTime: new Date(`${year}-01-03T18:30:00Z`),
    bookingUrl: "https://www.basbio.dk/OrderMovieTicket.aspx?showId=87",
  });
});

test("all four MovieHouse venue hosts are isolated; Helsingør explicitly fails closed", async () => {
  for (const slug of ["hellerup", "hjorring", "ringsted", "slagelse"]) {
    const result = await getMovieHouseMovies(901, slug, fixture());
    expect(result.showings[0]?.providerSessionId).toBe(`${slug}:59629`);
    expect(result.showings[0]?.bookingUrl).toStartWith(
      `https://${slug}.moviehouse.dk/`,
    );
  }
  await expect(
    getMovieHouseMovies(901, "helsingor", fixture()),
  ).rejects.toThrow("invalid cinema configuration");
});

test("unsafe configuration never performs HTTP", async () => {
  let calls = 0;
  const request: Request = async () => {
    calls++;
    throw new Error("unexpected HTTP");
  };
  for (const slug of [
    "helsingoer",
    "unknown",
    "HELLERUP",
    "hellerup.evil.test",
    "../hellerup",
    "https://hellerup.moviehouse.dk",
  ])
    await expect(getMovieHouseMovies(901, slug, request)).rejects.toThrow(
      "configuration",
    );
  await expect(getMovieHouseMovies(0, "hellerup", request)).rejects.toThrow(
    "configuration",
  );
  expect(calls).toBe(0);
});

test("challenge, HTTP error, filtered/stale/wrong-day and incomplete pages reject atomically", async () => {
  for (const status of [302, 403, 429, 500])
    await expect(
      getMovieHouseMovies(901, "hellerup", async () => ({
        status,
        text: async () => "error",
      })),
    ).rejects.toThrow(`HTTP ${status}`);
  for (const mutate of [
    () => "<html>Challenge</html>",
    (s: string) =>
      s.replace(
        'id="currentChoosenCategory" value="0"',
        'id="currentChoosenCategory" value="5"',
      ),
    (s: string) =>
      s.replace(
        `id="currentDateControl" value="${day()}"`,
        'id="currentDateControl" value="2000-01-01"',
      ),
    (s: string) =>
      s.replace(
        'name="TotalMoviesCount" value="1"',
        'name="TotalMoviesCount" value="2"',
      ),
    (s: string) => s.replaceAll('class="timeonside"', 'class="unknown-layout"'),
    (s: string) =>
      s.replaceAll(
        "/order_movie_ticket/",
        "https://evil.test/order_movie_ticket/",
      ),
    (s: string) => s.replaceAll("10:45", "25:45"),
    (s: string) =>
      s.replace(`data-is-date="${day(90)}"`, 'data-is-date="2027-02-30"'),
  ])
    await expect(
      getMovieHouseMovies(901, "hellerup", fixture(mutate)),
    ).rejects.toThrow();
  await expect(
    getMovieHouseMovies(
      901,
      "hellerup",
      fixture((s, date) => (date === day(90) ? "broken last page" : s)),
    ),
  ).rejects.toThrow();
});

test("deduplicates identical sessions and rejects conflicting sessions or unidentified future slots", async () => {
  const result = await getMovieHouseMovies(
    901,
    "hellerup",
    fixture((s, date) =>
      date === day()
        ? s
        : s.replace(
            button(date === day(1) ? "59629" : "56113"),
            button(date === day(1) ? "59629" : "56113").repeat(2),
          ),
    ),
  );
  expect(result.showings).toHaveLength(2);
  await expect(
    getMovieHouseMovies(
      901,
      "hellerup",
      fixture((s, date) =>
        date === day() ? s : page(date, card(button("59629"))),
      ),
    ),
  ).rejects.toThrow("conflicting session");
  await expect(
    getMovieHouseMovies(
      901,
      "hellerup",
      fixture((s, date) =>
        date === day()
          ? s
          : page(
              date,
              card('<button class="btn-filmtime inactive">10:45</button>'),
            ),
      ),
    ),
  ).rejects.toThrow("booking identity");
});

test("special event labels retain the exact session time and full event title", async () => {
  const result = await getMovieHouseMovies(
    901,
    "hellerup",
    fixture((s) =>
      s
        .replaceAll(
          'class="btn-filmtime"',
          'class="btn-filmtime specialevent" title="Mød Bodil Jørgensen"',
        )
        .replaceAll("</span>10:45", "</span>Mød Bod... 19:20"),
    ),
  );
  expect(result.showings[0]?.showingAdditionalData).toEqual([
    "Screen 5",
    "Mød Bodil Jørgensen",
  ]);
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    moment.tz(`${day(1)}T19:20:00`, "Europe/Copenhagen").toISOString(),
  );
});

test("Copenhagen summer/winter offsets and DST gaps/overlaps are not guessed", async () => {
  const year = moment.tz("Europe/Copenhagen").year() + 1;
  for (const target of [`${year}-01-15`, `${year}-07-15`]) {
    const result = await getMovieHouseMovies(901, "hellerup", async (url) => {
      const date = url.endsWith("/") ? day() : target;
      return {
        status: 200,
        text: async () =>
          page(date, card(date === day() ? "" : button()), [day(), target]),
      };
    });
    expect(result.showings[0]?.dateTime.toISOString()).toBe(
      `${target}T${target.includes("07-") ? "08" : "09"}:45:00.000Z`,
    );
  }
  const transitions = [3, 10].map((month) =>
    moment
      .utc([year, month - 1])
      .endOf("month")
      .day(0)
      .format("YYYY-MM-DD"),
  );
  for (const target of transitions)
    await expect(
      getMovieHouseMovies(901, "hellerup", async (url) => {
        const date = url.endsWith("/") ? day() : target;
        return {
          status: 200,
          text: async () =>
            page(date, card(date === day() ? "" : button("59629", "02:30")), [
              day(),
              target,
            ]),
        };
      }),
    ).rejects.toThrow("Copenhagen showtime");
});

// eslint-disable-next-line turbo/no-undeclared-env-vars -- Opt-in network test, never a Turbo build input.
test.skipIf(!process.env.MOVIEHOUSE_LIVE)(
  "live MovieHouse programmes include future dates",
  async () => {
    for (const slug of ["hellerup", "hjorring", "ringsted", "slagelse"]) {
      const result = await getMovieHouseMovies(901, slug);
      expect(result.movies.length).toBeGreaterThan(0);
      expect(
        result.showings.some(
          (s) => s.dateTime.valueOf() > Date.now() + 86_400_000,
        ),
      ).toBe(true);
      console.log(
        slug,
        result.movies.length,
        result.showings.length,
        result.showings.at(-1)?.dateTime.toISOString(),
      );
    }
  },
  240_000,
);
