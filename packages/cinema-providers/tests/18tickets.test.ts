/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { describe, expect, test } from "bun:test";

import type { fetchTextWithBun } from "@waslaeuftin/cinema-providers/internal/fetchText";
import {
  get18TicketsMovies,
  get18TicketsOnSale,
} from "@waslaeuftin/cinema-providers/internal/providers/18tickets/get18TicketsMovies";

const origin = "https://eurcine.ccroma.18tickets.it";
const sessionId = "c856b9ec-d3a5-4b86-8b1f-07d25a1b7730";
const epoch = Date.parse("2027-07-01T17:30:00Z");
const link = (
  host = origin,
  id = sessionId,
  time: string | number = epoch,
  film = "95430",
) =>
  `<a data-time='${time}' href='${host}/film/${film}/${id}#theater-init'><li>19:30<br> Sala 2 Dolby Atmos</li></a>`;
const card = (
  sessions = link(),
  film = "95430",
  title = "Un film &amp; altro",
) => `
  <div class='movie movie--preview'>
    <h6><a class='movie__title' href='${origin}/film/${film}?ref_date=2027-07-01'>${title}</a></h6>
    <div class='movie__images'><img src='https://cdn.18tickets.net/ccroma/poster.jpg'></div>
    <p class='movie__option'><strong>Regia:</strong> Un Regista</p>
    <p class='movie__option'><strong>Con:</strong> Prima Attrice, Secondo Attore, Nome tron...</p>
    <p class='movie__option'><strong>Lingua:</strong> Italiano</p>
    <p class='movie__option'><strong>Età:</strong> +6</p>
    <p class='movie__option'><strong>Genere:</strong> Dramma</p>
    <p class='movie__option'><strong>Anno:</strong> 2026</p>
    <p class='movie__time'>Durata: 135 min</p>
    <div class='schedule-section-show'>${sessions}</div>
    <a class='trailer-sample' href='https://www.youtube.com/watch?v=BlAyKxScwyk'>Guarda il trailer</a>
  </div>`;
const requestFor =
  (body: string, status = 200): typeof fetchTextWithBun =>
  () =>
    Promise.resolve({ status, body });

test("18tickets retains native identities, epoch time, direct booking and metadata without checkout requests", async () => {
  const calls: string[] = [];
  const catalog = await get18TicketsMovies(
    42,
    "eurcine.ccroma",
    (url, headers) => {
      calls.push(url);
      expect(headers.Accept).toBe("*/*");
      return Promise.resolve({ status: 200, body: card() });
    },
  );
  expect(calls).toEqual([`${origin}/`]);
  expect(catalog.provider).toBe("18tickets");
  expect(catalog.movies).toHaveLength(1);
  expect(catalog.movies[0]).toMatchObject({
    cinemaId: 42,
    name: "Un film & altro",
    provider: "18tickets",
    providerFilmId: "eurcine.ccroma:95430",
    evidence: {
      director: "Un Regista",
      cast: ["Prima Attrice", "Secondo Attore"],
      productionYear: 2026,
      runtimeMinutes: 135,
      youtubeTrailerIds: ["BlAyKxScwyk"],
    },
    sourceMetadata: {
      fallback: {
        posterUrl: "https://cdn.18tickets.net/ccroma/poster.jpg",
        trailerUrl: "https://www.youtube.com/watch?v=BlAyKxScwyk",
        genres: "Dramma",
        certification: "+6",
      },
    },
  });
  expect(catalog.showings[0]).toMatchObject({
    providerFilmId: "eurcine.ccroma:95430",
    providerSessionId: `eurcine.ccroma:${sessionId}`,
    dateTime: new Date(epoch),
    bookingUrl: `${origin}/film/95430/${sessionId}#theater-init`,
    showingAdditionalData: ["Italiano", "Sala 2 Dolby Atmos"],
    sourceMetadata: { booking: {} },
  });
  expect(catalog.completeCinemaPrograms).toBeUndefined();
});

test("18tickets ignores sibling venues, upcoming-only cards and exact duplicate sessions", async () => {
  const body =
    card(link() + link() + link("https://flora.ccroma.18tickets.it")) +
    card("", "123", "Coming soon");
  const catalog = await get18TicketsMovies(
    42,
    "eurcine.ccroma",
    requestFor(body),
  );
  expect(catalog.movies).toHaveLength(1);
  expect(catalog.showings).toHaveLength(1);
});

test("18tickets accepts a cinema's own booking domain only for that venue", async () => {
  const plaza = "https://plaza.plazanapoli.multisalaplaza.it";
  const sibling = "https://astoria.anzioastoria.cinemadianzio.it";
  const body = card(link(plaza) + link(sibling, "other")).replace(
    origin,
    plaza,
  );
  const catalog = await get18TicketsMovies(
    42,
    "plaza.plazanapoli",
    requestFor(body),
  );
  expect(catalog.showings.map((s) => s.bookingUrl)).toEqual([
    `${plaza}/film/95430/${sessionId}#theater-init`,
  ]);
});

test("Foggia's film domain cannot supply checkout links", async () => {
  const film = "https://www.lacittadelcinema.it";
  const checkout = "https://lacittadelcinema.lacittadelcinema.it";
  const body = card(link(checkout) + link(film, "other")).replace(origin, film);
  const catalog = await get18TicketsMovies(
    42,
    "lacittadelcinema",
    requestFor(body),
  );
  expect(catalog.showings.map((s) => s.bookingUrl)).toEqual([
    `${checkout}/film/95430/${sessionId}#theater-init`,
  ]);
});

test("18tickets handles relative links and retains distinct sessions at the same instant", async () => {
  const body = card(link("", "first") + link("", "second"));
  const catalog = await get18TicketsMovies(
    42,
    "eurcine.ccroma",
    requestFor(body),
  );
  expect(catalog.showings).toHaveLength(2);
  expect(catalog.showings[0]?.bookingUrl).toStartWith(`${origin}/film/95430/`);
});

test("18tickets supports single-label customers and translated metadata labels without guessed enrichment", async () => {
  const body = card()
    .replaceAll(origin, "https://coneglianocinergia.18tickets.it")
    .replace("Regia:", "Director:")
    .replace("Con:", "With:")
    .replace("Lingua:", "Language:")
    .replace("Età:", "Age:")
    .replace(/<p class='movie__time'>.*?<\/p>/, "")
    .replace(/<p class='movie__option'><strong>Anno:.*?<\/p>/, "");
  const catalog = await get18TicketsMovies(
    42,
    "coneglianocinergia",
    requestFor(body),
  );
  expect(catalog.movies[0]?.providerFilmId).toBe("coneglianocinergia:95430");
  expect(catalog.movies[0]?.evidence).toMatchObject({
    director: "Un Regista",
    cast: ["Prima Attrice", "Secondo Attore"],
  });
  expect(catalog.movies[0]?.evidence?.productionYear).toBeUndefined();
  expect(catalog.movies[0]?.evidence?.runtimeMinutes).toBeUndefined();
  expect(catalog.movies[0]?.sourceMetadata?.fallback).toMatchObject({
    certification: "+6",
  });
});

test("18tickets rejects a circuit mapping even when its cards contain several venues", async () => {
  const body = card(
    link() + link("https://flora.ccroma.18tickets.it"),
  ).replaceAll(
    `${origin}/film/95430?`,
    "https://ccroma.18tickets.it/film/95430?",
  );
  await Promise.resolve(
    expect(get18TicketsMovies(42, "ccroma", requestFor(body))).rejects.toThrow(
      "unscoped",
    ),
  );
});

test("18tickets epoch milliseconds distinguish both occurrences of a DST fold", async () => {
  const times = ["2027-10-31T00:30:00Z", "2027-10-31T01:30:00Z"];
  const body = card(
    times
      .map((time, i) => link(origin, `session-${i}`, Date.parse(time)))
      .join(""),
  );
  const catalog = await get18TicketsMovies(
    42,
    "eurcine.ccroma",
    requestFor(body),
  );
  expect(catalog.showings.map((show) => show.dateTime.toISOString())).toEqual(
    times.map((time) => new Date(time).toISOString()),
  );
});

describe("18tickets fails closed", () => {
  for (const mapping of [
    "",
    "https://eurcine.ccroma.18tickets.it",
    "eurcine.ccroma.18tickets.it",
    "../ccroma",
    "ccroma/path",
    "ccroma?x=y",
    "user@ccroma",
    "ccroma:443",
    "ccroma.",
    "-ccroma",
    "a.b.c",
    "a".repeat(121),
  ]) {
    test(`rejects mapping ${mapping}`, async () => {
      let called = false;
      await Promise.resolve(
        expect(
          get18TicketsMovies(42, mapping, () => {
            called = true;
            return Promise.resolve({ status: 200, body: card() });
          }),
        ).rejects.toThrow("invalid cinema or subdomain"),
      );
      expect(called).toBe(false);
    });
  }
  for (const [name, body] of [
    ["empty", ""],
    ["challenge", "<html>Just a moment</html>"],
    ["selector", "<h1>Seleziona la struttura</h1>"],
    ["circuit programme", card(link("https://flora.ccroma.18tickets.it"))],
    [
      "seconds instead of milliseconds",
      card(link(origin, sessionId, 1803922200)),
    ],
    ["malformed time", card(link(origin, sessionId, "not-a-time"))],
    ["missing time", card(link().replace(/data-time='\d+'/g, "data-time=''"))],
    ["wrong film", card(link(origin, sessionId, epoch, "123"))],
    ["missing title", card().replace("Un film &amp; altro", "")],
    [
      "conflicting session",
      card(link() + link(origin, sessionId, epoch + 1000)),
    ],
  ]) {
    test(`rejects ${name}`, async () => {
      await Promise.resolve(
        expect(
          get18TicketsMovies(42, "eurcine.ccroma", requestFor(body ?? "")),
        ).rejects.toThrow("18tickets:"),
      );
    });
  }
  test("rejects failed HTTP response", async () => {
    await Promise.resolve(
      expect(
        get18TicketsMovies(42, "eurcine.ccroma", requestFor(card(), 503)),
      ).rejects.toThrow("503"),
    );
  });
  test("rejects invalid local cinema ID", async () => {
    await Promise.resolve(
      expect(
        get18TicketsMovies(0, "eurcine.ccroma", requestFor(card())),
      ).rejects.toThrow("invalid cinema"),
    );
  });
});

for (const mapping of [
  "eurcine.ccroma",
  "giuliocesare.ccroma",
  "cinema.barberini",
  "coneglianocinergia",
  "luxaprilia",
]) {
  test.skipIf(process.env.RUN_LIVE_PROVIDER_TESTS !== "1")(
    `18tickets live: ${mapping}`,
    async () => {
      const catalog = await get18TicketsMovies(42, mapping);
      expect(catalog.movies.length).toBeGreaterThan(0);
      expect(catalog.showings.length).toBeGreaterThan(0);
      expect(catalog.completeCinemaPrograms).toBeUndefined();
      expect(
        catalog.showings.every(
          (show) =>
            new URL(show.bookingUrl ?? "").hostname ===
            `${mapping}.18tickets.it`,
        ),
      ).toBe(true);
      console.info(
        `${mapping}: ${catalog.movies.length} movies, ${catalog.showings.length} sessions; ${catalog.showings[0]?.bookingUrl}`,
      );
    },
    { timeout: 70000 },
  );
}

test("18tickets reads a film's sessions from the ticket page and rejects other pages", async () => {
  const lookup = (body: string, status = 200) =>
    get18TicketsOnSale(
      "eurcine.ccroma",
      "eurcine.ccroma:95430",
      `eurcine.ccroma:${sessionId}`,
      requestFor(body, status),
    );
  const film = "<input id='film-identification' type='hidden' value='x'>";
  const session = (id: string) =>
    `<a class='film-projection smooth-scroller' data-film='f' data-id='${id}'>19:30</a>`;
  expect(await lookup(film + session(sessionId) + session("other"))).toEqual([
    `eurcine.ccroma:${sessionId}`,
    "eurcine.ccroma:other",
  ]);
  for (const page of ["<h1>Challenge</h1>", film, session("other")])
    await expect(lookup(page)).rejects.toThrow("unrecognised ticket page");
  await expect(lookup("", 429)).rejects.toThrow("429");
});
