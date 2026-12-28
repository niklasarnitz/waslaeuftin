/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";

import { getMoviesAtMovies } from "@waslaeuftin/cinema-providers/internal/providers/ireland/moviesAt";
import { getOdeonIeMovies } from "@waslaeuftin/cinema-providers/internal/providers/ireland/odeon";

// Minimal, source-shaped Entertainment.ie markup, not an invented JSON feed.
const page = (odeon = false, day = "Fri 1 Jan", time = "19:30") => `
<h1>${odeon ? "ODEON Blanchardstown" : "Movies @ Swords"}</h1>
<a href="?day=28-12-2026">Today</a>
<div class="movie-times-block"><div class="movie-header">
<h3>A &amp; B</h3><p><strong>Running time:</strong> 121 mins</p>
${odeon ? '<a class="btn-book-tickets" href="https://www.odeoncinemas.ie/cinemas/blanchardstown/">Venue Website</a>' : ""}
</div><div class="airings-block"><div>
<p class="date-header">${day}</p><div class="time-item">
${odeon ? '<div class="single-time-item">' : '<a class="single-time-item" href="https://moviesatswords.admit-one.eu/?p=tickets&amp;perfCode=355379?utm_source=entertainmentie&amp;utm_medium=cinema-listings">'}
<span class="time-display">${time}</span><span class="sub-type">2D</span>
${odeon ? "</div>" : "</a>"}</div></div></div></div>`;
const response =
  (body: string, status = 200) =>
  () =>
    Promise.resolve({ status, text: () => Promise.resolve(body) });

beforeEach(() => setSystemTime(new Date("2026-12-28T12:00:00Z")));
afterEach(() => setSystemTime());

test("MoviesAt uses the verified public alternative and native venue-scoped perfCode", async () => {
  const urls: string[] = [];
  const result = await getMoviesAtMovies(900, "swords", (url, init) => {
    urls.push(url);
    expect(init?.redirect).toBe("error");
    return response(page())();
  });
  expect(urls).toEqual([
    "https://entertainment.ie/cinema/cinema-listings/dublin/movies-at-swords/",
  ]);
  expect(result).toMatchObject({
    provider: "MoviesAt",
    fetchedCinemaIds: [900],
  });
  expect(result.movies).toMatchObject([
    { name: "A & B", evidence: { runtimeMinutes: 121 } },
  ]);
  expect(result.showings).toMatchObject([
    {
      provider: "MoviesAt",
      providerSessionId: "moviesatswords.admit-one.eu:355379",
      bookingUrl:
        "https://moviesatswords.admit-one.eu/?p=tickets&perfCode=355379",
      dateTime: new Date("2027-01-01T19:30:00Z"),
      showingAdditionalData: ["2D"],
      sourceMetadata: { timezone: "Europe/Dublin" },
    },
  ]);
  expect(result.completeCinemaPrograms).toBeUndefined();
  expect(result.movies[0]?.providerFilmId).toBeUndefined();
});

test("OdeonIE exposes honest composite identity and source-provided venue booking URL", async () => {
  const first = await getOdeonIeMovies(
    901,
    "blanchardstown",
    response(page(true)),
  );
  setSystemTime(new Date("2026-12-28T13:00:00Z"));
  const second = await getOdeonIeMovies(
    901,
    "blanchardstown",
    response(page(true)),
  );
  expect(first.provider).toBe("OdeonIE");
  expect(first.showings[0]?.providerSessionId).toBe(
    second.showings[0]?.providerSessionId,
  );
  expect(first.showings[0]).toMatchObject({
    bookingUrl: "https://www.odeoncinemas.ie/cinemas/blanchardstown/",
    sourceMetadata: {
      sessionIdentity: "listing-composite",
      bookingUrlKind: "venue",
    },
  });
  expect(first.completeCinemaPrograms).toBeUndefined();
});

test("Dublin summer timestamps convert to UTC, independently of machine timezone", async () => {
  setSystemTime(new Date("2026-07-01T10:00:00Z"));
  const html = page(false, "Wed 1 Jul").replace("28-12-2026", "01-07-2026");
  const result = await getMoviesAtMovies(900, "swords", response(html));
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    "2026-07-01T18:30:00.000Z",
  );
});

test("deduplicates identical source sessions and rejects conflicting native identities", async () => {
  const html = page();
  const duplicate = html + html;
  expect(
    (await getMoviesAtMovies(900, "swords", response(duplicate))).showings,
  ).toHaveLength(1);
  await expect(
    getMoviesAtMovies(
      900,
      "swords",
      response(html + page(false, "Fri 1 Jan", "20:00")),
    ),
  ).rejects.toThrow("conflicting session");
});

test("fails closed on HTTP errors, challenges, wrong venues, empty and stale pages", async () => {
  await expect(
    getMoviesAtMovies(900, "swords", response("Forbidden", 403)),
  ).rejects.toThrow("HTTP 403");
  for (const html of [
    "<title>Just a moment...</title>",
    page().replace("Movies @ Swords", "Movies @ Dundrum"),
    page().replace("28-12-2026", "27-12-2026"),
    '<h1>Movies @ Swords</h1><a href="?day=28-12-2026">Today</a>',
  ]) {
    await expect(
      getMoviesAtMovies(900, "swords", response(html)),
    ).rejects.toThrow();
  }
});

test("rejects invalid, past, impossible and out-of-horizon session dates/times", async () => {
  for (const html of [
    page(false, "Thu 1 Jan"),
    page(false, "Sun 27 Dec"),
    page(false, "Fri 1 Jan", "25:00"),
    page(false, "Mon 28 Jun"),
  ]) {
    await expect(
      getMoviesAtMovies(900, "swords", response(html)),
    ).rejects.toThrow();
  }
  setSystemTime(new Date("2027-03-28T00:00:00Z"));
  await expect(
    getMoviesAtMovies(
      900,
      "swords",
      response(
        page(false, "Sun 28 Mar", "01:30").replace("28-12-2026", "28-03-2027"),
      ),
    ),
  ).rejects.toThrow("Dublin session time");
});

test("rejects ambiguous autumn Dublin times rather than guessing an offset", async () => {
  setSystemTime(new Date("2026-10-25T00:00:00Z"));
  await expect(
    getMoviesAtMovies(
      900,
      "swords",
      response(
        page(false, "Sun 25 Oct", "01:30").replace("28-12-2026", "25-10-2026"),
      ),
    ),
  ).rejects.toThrow("Dublin session time");
});

test("rejects foreign, cross-venue, credentialed and non-session booking URLs", async () => {
  for (const host of [
    "evil.example",
    "moviesatdundrum.admit-one.eu",
    "user@moviesatswords.admit-one.eu",
  ]) {
    await expect(
      getMoviesAtMovies(
        900,
        "swords",
        response(page().replace("moviesatswords.admit-one.eu", host)),
      ),
    ).rejects.toThrow("booking link");
  }
  await expect(
    getMoviesAtMovies(
      900,
      "swords",
      response(page().replace("perfCode=355379", "perfCode=nope")),
    ),
  ).rejects.toThrow("booking link");
  await expect(
    getOdeonIeMovies(
      901,
      "blanchardstown",
      response(
        page(true).replace("/cinemas/blanchardstown/", "/cinemas/belfast/"),
      ),
    ),
  ).rejects.toThrow("booking link");
});

test("invalid cinema configuration never issues a request", async () => {
  const request = () => {
    throw new Error("unexpected network request");
  };
  for (const slug of [
    "belfast",
    "__proto__",
    "../swords",
    "https://evil.example",
  ]) {
    await expect(getOdeonIeMovies(900, slug, request)).rejects.toThrow(
      "configuration",
    );
    await expect(getMoviesAtMovies(900, slug, request)).rejects.toThrow(
      "configuration",
    );
  }
  await expect(getMoviesAtMovies(0, "swords", request)).rejects.toThrow(
    "configuration",
  );
});

// eslint-disable-next-line turbo/no-undeclared-env-vars -- Opt-in direct Bun test, never a cached task.
const live = process.env.IRELAND_PROVIDER_LIVE === "1" ? test : test.skip;
for (const slug of ["swords", "dundrum", "gorey", "dungarvan", "the-square"]) {
  live(
    `LIVE MoviesAt ${slug}`,
    async () => {
      setSystemTime();
      const result = await getMoviesAtMovies(900, slug);
      expect(result.showings.length).toBeGreaterThan(0);
      expect(
        result.showings.every(
          (showing) => showing.bookingUrl && showing.providerSessionId,
        ),
      ).toBe(true);
      console.log(
        `MoviesAt ${slug}: ${result.movies.length} films, ${result.showings.length} sessions`,
      );
    },
    90_000,
  );
}
for (const slug of [
  "blanchardstown",
  "cavan",
  "charlestown",
  "coolock",
  "limerick",
  "naas",
  "newbridge",
  "point-square",
  "portlaoise",
  "stillorgan",
  "waterford",
]) {
  live(
    `LIVE OdeonIE ${slug}`,
    async () => {
      setSystemTime();
      const result = await getOdeonIeMovies(901, slug);
      expect(result.showings.length).toBeGreaterThan(0);
      expect(
        result.showings.every(
          (showing) => showing.bookingUrl && showing.providerSessionId,
        ),
      ).toBe(true);
      console.log(
        `OdeonIE ${slug}: ${result.movies.length} films, ${result.showings.length} sessions`,
      );
    },
    90_000,
  );
}
