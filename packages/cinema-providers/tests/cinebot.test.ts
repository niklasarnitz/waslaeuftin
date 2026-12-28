import { expect, test } from "bun:test";

import type { fetchTextWithBun } from "@waslaeuftin/cinema-providers/internal/fetchText";
import { getCinebotMovies } from "@waslaeuftin/cinema-providers/internal/providers/cinebot/getCinebotMovies";

const base = "https://ticket.cinebot.it/corallobardolino/";
const event = (id = "87547") => ({
  "@type": "Event",
  name: "A film & something",
  startDate: "2027-01-01T18:00:00+01:00",
  eventStatus: "https://schema.org/EventScheduled",
  workPresented: {
    "@type": "Movie",
    name: "A film & something",
    image: `${base}titolo/12343/locandina/hq`,
    sameAs: "https://www.themoviedb.org/movie/1260649",
  },
  location: {
    "@type": "MovieTheater",
    name: "Cinema Teatro Corallo",
    address: {
      streetAddress: "Via Fosse, 13",
      addressLocality: "Bardolino",
      addressCountry: "IT",
    },
  },
  offers: { url: `${base}evento/${id}` },
});
const programme = (ids = ["87547"]) =>
  ids
    .map(
      (id) =>
        `<div class="prog-spettacolo"><a href="${base}evento/${id}">18:00</a></div>`,
    )
    .join("");
const jsonPage = (value: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const requestFor = (
  events: unknown[] = [event()],
  ids = ["87547"],
): typeof fetchTextWithBun => {
  let index = 0;
  return (url) =>
    Promise.resolve({
      status: 200,
      body: url.endsWith("/programmazione")
        ? programme(ids)
        : jsonPage(events[index++]),
    });
};

test("Cinebot retains native identities, offset time, TMDB and first-party venue evidence", async () => {
  const calls: string[] = [];
  const mock = requestFor();
  const result = await getCinebotMovies(42, "corallobardolino", (...args) => {
    calls.push(args[0]);
    return mock(...args);
  });
  expect(calls).toEqual([`${base}programmazione`, `${base}evento/87547`]);
  expect(result.provider).toBe("Cinebot");
  expect(result.movies[0]).toMatchObject({
    name: "A film & something",
    providerFilmId: "corallobardolino:12343",
    evidence: { tmdbId: 1260649 },
    sourceMetadata: { location: { name: "Cinema Teatro Corallo" } },
  });
  expect(result.showings[0]).toMatchObject({
    cinemaId: 42,
    provider: "Cinebot",
    providerSessionId: "corallobardolino:87547",
    dateTime: new Date("2027-01-01T17:00:00Z"),
    bookingUrl: `${base}evento/87547`,
    sourceMetadata: { booking: {} },
  });
  expect(result.completeCinemaPrograms).toBeUndefined();
});

test("Cinebot excludes theatre falsely typed Movie and unidentified films", async () => {
  const theatre = { ...event("2"), performer: "Teatro Telaio" };
  const unknown = event("3");
  unknown.workPresented.sameAs = "";
  const result = await getCinebotMovies(
    42,
    "corallobardolino",
    requestFor([event(), theatre, unknown], ["87547", "2", "3"]),
  );
  expect(result.showings).toHaveLength(1);
  expect(result.movies).toHaveLength(1);
});

test("Cinebot deduplicates native events and upgrades first-party HTTP JSON links", async () => {
  const film = event();
  film.workPresented.image = film.workPresented.image.replace(
    "https:",
    "http:",
  );
  film.offers.url = film.offers.url.replace("https:", "http:");
  const result = await getCinebotMovies(
    42,
    "corallobardolino",
    requestFor([film], ["87547", "87547"]),
  );
  expect(result.showings).toHaveLength(1);
});

test("Cinebot handles summer and both DST fold offsets without local-time guesses", async () => {
  const dates = [
    "2027-07-01T19:00:00+02:00",
    "2027-10-31T02:30:00+02:00",
    "2027-10-31T02:30:00+01:00",
  ];
  const ids = ["1", "2", "3"];
  const result = await getCinebotMovies(
    42,
    "corallobardolino",
    requestFor(
      dates.map((startDate, i) => ({ ...event(ids[i]), startDate })),
      ids,
    ),
  );
  expect(result.showings.map((show) => show.dateTime.toISOString())).toEqual([
    "2027-07-01T17:00:00.000Z",
    "2027-10-31T00:30:00.000Z",
    "2027-10-31T01:30:00.000Z",
  ]);
});

test("Cinebot tolerates first-party literal description newlines without repairing other JSON errors", async () => {
  const body = jsonPage({
    ...event(),
    description: "First line\r\nSecond line",
  }).replace("\\r\\n", "\r\n");
  const result = await getCinebotMovies(42, "corallobardolino", (url) =>
    Promise.resolve({
      status: 200,
      body: url.endsWith("programmazione") ? programme() : body,
    }),
  );
  expect(result.showings).toHaveLength(1);
});

for (const mapping of [
  "",
  "../x",
  "a/b",
  "a?x",
  "a#x",
  "a@b",
  "-x",
  "x.",
  "https://ticket.cinebot.it/x",
  "a".repeat(101),
]) {
  test(`Cinebot rejects mapping ${mapping} before requesting`, async () => {
    let called = false;
    await Promise.resolve(
      expect(
        getCinebotMovies(42, mapping, () => {
          called = true;
          return Promise.resolve({ status: 200, body: "" });
        }),
      ).rejects.toThrow("invalid cinema or venue slug"),
    );
    expect(called).toBe(false);
  });
}

test("Cinebot permits dotted venue slugs", async () => {
  const mock = requestFor();
  const result = await getCinebotMovies(
    42,
    "s.tommasomoro",
    async (url, ...args) => {
      const response = await mock(url, ...args);
      return {
        ...response,
        body: response.body.replaceAll("corallobardolino", "s.tommasomoro"),
      };
    },
  );
  expect(result.showings[0]?.providerSessionId).toBe("s.tommasomoro:87547");
});

for (const [name, mutate] of Object.entries({
  "offsetless date": (film: ReturnType<typeof event>) => {
    film.startDate = "2027-01-01T18:00:00";
  },
  "invalid date": (film: ReturnType<typeof event>) => {
    film.startDate = "2027-99-01T18:00:00+01:00";
  },
  "sibling venue": (film: ReturnType<typeof event>) => {
    film.workPresented.image =
      "https://ticket.cinebot.it/other/titolo/1/locandina";
  },
  "external link": (film: ReturnType<typeof event>) => {
    film.offers.url = "https://example.org/corallobardolino/evento/87547";
  },
  "wrong event": (film: ReturnType<typeof event>) => {
    film.offers.url = `${base}evento/123`;
  },
  "wrong title": (film: ReturnType<typeof event>) => {
    film.name = "Different film";
  },
  "missing venue": (film: ReturnType<typeof event>) => {
    film.location.address.addressLocality = "";
  },
})) {
  test(`Cinebot rejects ${name}`, async () => {
    const film = event();
    mutate(film);
    await Promise.resolve(
      expect(
        getCinebotMovies(42, "corallobardolino", requestFor([film])),
      ).rejects.toThrow("Cinebot:"),
    );
  });
}

test("Cinebot rejects multi-venue programmes and conflicting native films", async () => {
  for (const conflict of ["venue", "film"]) {
    const second = event("2");
    if (conflict === "venue")
      second.location.address.streetAddress = "Different street";
    else second.workPresented.sameAs = "https://www.themoviedb.org/movie/123";
    await Promise.resolve(
      expect(
        getCinebotMovies(
          42,
          "corallobardolino",
          requestFor([event(), second], ["87547", "2"]),
        ),
      ).rejects.toThrow("Cinebot:"),
    );
  }
});

test("Cinebot fails closed on empty, challenged, malformed and non-film responses", async () => {
  for (const body of [
    "",
    "Just a moment",
    jsonPage({}),
    '<script type="application/ld+json">{</script>',
  ]) {
    await Promise.resolve(
      expect(
        getCinebotMovies(42, "corallobardolino", (url) =>
          Promise.resolve({
            status: 200,
            body: url.endsWith("programmazione") ? programme() : body,
          }),
        ),
      ).rejects.toThrow("Cinebot:"),
    );
  }
  const film = event();
  film.eventStatus = "https://schema.org/EventCancelled";
  await Promise.resolve(
    expect(
      getCinebotMovies(42, "corallobardolino", requestFor([film])),
    ).rejects.toThrow("no safely identified"),
  );
  film.workPresented.sameAs = "";
  await Promise.resolve(
    expect(
      getCinebotMovies(42, "corallobardolino", requestFor([film])),
    ).rejects.toThrow("no safely identified"),
  );
  await Promise.resolve(
    expect(
      getCinebotMovies(0, "corallobardolino", requestFor()),
    ).rejects.toThrow("invalid cinema"),
  );
});

test("Cinebot stops immediately on 429 without retrying or fetching remaining events", async () => {
  const calls: string[] = [];
  await Promise.resolve(
    expect(
      getCinebotMovies(42, "corallobardolino", (url) => {
        calls.push(url);
        return Promise.resolve(
          url.endsWith("programmazione")
            ? { status: 200, body: programme(["1", "2"]) }
            : { status: 429, body: "Rate limited" },
        );
      }),
    ).rejects.toThrow("429"),
  );
  expect(calls).toHaveLength(2);
});
