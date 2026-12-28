/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";

import { getCineworldIeMovies } from "@waslaeuftin/cinema-providers/internal/providers/ireland/listings";

const page = (anchor = "28-12-2026", label = "Fri 1 Jan", time = "19:30") => `
<h1>Cineworld Dublin</h1><a href="?day=${anchor}">Today</a>
<div class="movie-times-block"><div class="movie-header">
<h3>A &amp; B</h3><p><strong>Running time:</strong> 121 mins</p>
<a class="btn-book-tickets" href="https://www.cineworld.ie/">Venue Website</a>
</div><div class="airings-block"><div><p class="date-header">${label}</p>
<div class="time-item"><div class="single-time-item">
<span class="time-display">${time}</span><span class="sub-type">IMAX</span>
</div></div></div></div></div>`;
const response =
  (body: string, status = 200) =>
  () =>
    Promise.resolve({ status, text: () => Promise.resolve(body) });

beforeEach(() => setSystemTime(new Date("2026-12-28T12:00:00Z")));
afterEach(() => setSystemTime());

test("CineworldIE maps X07A4 to Dublin, with a stable composite ID and honest venue URL", async () => {
  const result = await getCineworldIeMovies(902, "X07A4", (url, init) => {
    expect(url).toBe(
      "https://entertainment.ie/cinema/cinema-listings/dublin/cineworld-dublin/",
    );
    expect(init?.redirect).toBe("error");
    return response(page())();
  });
  const again = await getCineworldIeMovies(902, "X07A4", response(page()));
  expect(result).toMatchObject({
    provider: "CineworldIE",
    fetchedCinemaIds: [902],
  });
  expect(result.showings).toMatchObject([
    {
      cinemaId: 902,
      provider: "CineworldIE",
      movieName: "A & B",
      dateTime: new Date("2027-01-01T19:30:00Z"),
      bookingUrl: "https://www.cineworld.ie/",
      showingAdditionalData: ["IMAX"],
      sourceMetadata: {
        timezone: "Europe/Dublin",
        sessionIdentity: "listing-composite",
        bookingUrlKind: "venue",
      },
    },
  ]);
  expect(result.showings[0]?.providerSessionId).toStartWith(
    "entertainment.ie:dublin/cineworld-dublin:",
  );
  expect(result.showings[0]?.providerSessionId).toBe(
    again.showings[0]?.providerSessionId,
  );
  expect(result.completeCinemaPrograms).toBeUndefined();
  expect(result.movies[0]?.providerFilmId).toBeUndefined();
});

test("CineworldIE rejects unknown IDs and invalid cinema IDs without fetching", async () => {
  const request = () => {
    throw new Error("unexpected fetch");
  };
  for (const id of [
    "",
    "x07a4",
    "X07A5",
    "__proto__",
    "https://evil.example",
  ]) {
    await expect(getCineworldIeMovies(902, id, request)).rejects.toThrow(
      "configuration",
    );
  }
  await expect(getCineworldIeMovies(-1, "X07A4", request)).rejects.toThrow(
    "configuration",
  );
});

test("CineworldIE rejects wrong venues, challenge responses, stale pages and foreign venue links", async () => {
  for (const html of [
    "<title>Just a moment...</title>",
    page().replace("Cineworld Dublin", "Cineworld Belfast"),
    page("27-12-2026"),
    page().replace("https://www.cineworld.ie/", "https://evil.example/"),
    page().replace(
      "https://www.cineworld.ie/",
      "https://user@www.cineworld.ie/",
    ),
  ]) {
    await expect(
      getCineworldIeMovies(902, "X07A4", response(html)),
    ).rejects.toThrow();
  }
  await expect(
    getCineworldIeMovies(902, "X07A4", response("Forbidden", 403)),
  ).rejects.toThrow("HTTP 403");
});

test("CineworldIE rejects Dublin DST gaps and folds", async () => {
  for (const [now, anchor, label] of [
    ["2027-03-28T00:00:00Z", "28-03-2027", "Sun 28 Mar"],
    ["2026-10-25T00:00:00Z", "25-10-2026", "Sun 25 Oct"],
  ] as const) {
    setSystemTime(new Date(now));
    await expect(
      getCineworldIeMovies(
        902,
        "X07A4",
        response(page(anchor, label, "01:30")),
      ),
    ).rejects.toThrow("Dublin session time");
  }
});

test("CineworldIE accepts unambiguous times on both sides of Dublin DST transitions", async () => {
  for (const [now, anchor, label, time, expected] of [
    [
      "2027-03-28T00:00:00Z",
      "28-03-2027",
      "Sun 28 Mar",
      "00:30",
      "2027-03-28T00:30:00.000Z",
    ],
    [
      "2027-03-28T00:00:00Z",
      "28-03-2027",
      "Sun 28 Mar",
      "02:30",
      "2027-03-28T01:30:00.000Z",
    ],
    [
      "2026-10-25T00:00:00Z",
      "25-10-2026",
      "Sun 25 Oct",
      "00:30",
      "2026-10-24T23:30:00.000Z",
    ],
    [
      "2026-10-25T00:00:00Z",
      "25-10-2026",
      "Sun 25 Oct",
      "02:30",
      "2026-10-25T02:30:00.000Z",
    ],
  ] as const) {
    setSystemTime(new Date(now));
    const result = await getCineworldIeMovies(
      902,
      "X07A4",
      response(page(anchor, label, time)),
    );
    expect(result.showings[0]?.dateTime.toISOString()).toBe(expected);
  }
});

// eslint-disable-next-line turbo/no-undeclared-env-vars -- Opt-in direct Bun test, never a cached task.
const live = process.env.IRELAND_PROVIDER_LIVE === "1" ? test : test.skip;
live(
  "LIVE CineworldIE Dublin X07A4",
  async () => {
    setSystemTime();
    const result = await getCineworldIeMovies(902, "X07A4");
    expect(result.provider).toBe("CineworldIE");
    expect(result.showings.length).toBeGreaterThan(0);
    expect(
      result.showings.every(
        (showing) =>
          showing.bookingUrl === "https://www.cineworld.ie/" &&
          showing.providerSessionId,
      ),
    ).toBe(true);
    console.log(
      `CineworldIE Dublin: ${result.movies.length} films, ${result.showings.length} sessions`,
    );
  },
  90_000,
);
