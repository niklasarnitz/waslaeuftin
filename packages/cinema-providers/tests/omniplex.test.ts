/* eslint-disable @typescript-eslint/require-await -- HTTP fixture doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { afterEach, expect, spyOn, test } from "bun:test";

import { getOmniplexMovies } from "../src/providers/ireland/omniplex";

const dates = ["2027-07-01", "2027-07-02"];
const slot = (id = "123", time = "20:20", href = `/booking/seats/cork/${id}`) =>
  `<a href="${href}"><div class="showTimeBox"><div class="topSection"><h4>${time}</h4><h4>€9.95</h4></div><div class="bottomSection"><p>MAXX 2</p><img alt="Subtitled" /></div></div></a>`;
const page = (date = dates[0], slots = slot(), days = dates) => `
  <form id="searchFilterForm" method="GET"><input name="action" value="processFilters"><input name="filterDate"></form>
  <select><optgroup label="Rep. of Ireland"><option id="cork" selected>Cork</option></optgroup></select>
  <div id="dateNav">${days.map((day) => `<button class="date-nav-item ${day === date ? "active" : ""}" data-date="${day}"></button>`).join("")}<button class="date-nav-item" data-date="calendar"></button></div>
  <section><img data-eventCode="09347447" src="/poster.jpg"><a href="/cinema/movie/test">Film &amp; Friends</a><p>2hrs 31min</p><span class="synopsis-short">A story.</span>${slots}</section>`;
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockPages(
  transform: (date: string, call: number) => string = (date, call) =>
    page(date, slot(String(call))),
) {
  const calls: string[] = [];
  const request = async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : input);
    calls.push(url.href);
    const date = url.searchParams.get("filterDate") ?? dates[0] ?? "";
    return new Response(transform(date, calls.length));
  };
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(request, { preconnect: originalFetch.preconnect }),
  );
  return calls;
}

test("follows processFilters GET date switching; native IDs, Dublin time, links, metadata", async () => {
  const calls = mockPages((date, call) =>
    page(date, slot(String(call)) + slot(String(call))),
  );
  const result = await getOmniplexMovies(900, "cork");
  expect(calls).toEqual([
    "https://www.omniplex.ie/cinema/showtimes/cork",
    "https://www.omniplex.ie/cinema/showtimes/cork?action=processFilters&filterDate=2027-07-02",
  ]);
  expect(result.provider).toBe("Omniplex");
  expect(result.fetchedCinemaIds).toEqual([900]);
  expect(result.completeCinemaPrograms).toBeUndefined();
  expect(result.movies).toHaveLength(1);
  expect(result.movies[0]).toMatchObject({
    name: "Film & Friends",
    providerFilmId: "09347447",
    evidence: { runtimeMinutes: 151 },
  });
  expect(result.showings).toHaveLength(2);
  expect(result.showings[0]).toMatchObject({
    providerSessionId: "cork:1",
    bookingUrl: "https://www.omniplex.ie/booking/seats/cork/1",
    showingAdditionalData: ["MAXX 2", "Subtitled"],
    sourceMetadata: { timezone: "Europe/Dublin" },
  });
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    "2027-07-01T19:20:00.000Z",
  );
});

test("winter uses UTC and sparse/empty advertised days never establish complete windows", async () => {
  mockPages(() => page("2027-01-01", slot(), ["2027-01-01"]));
  const result = await getOmniplexMovies(900, "cork");
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    "2027-01-01T20:20:00.000Z",
  );
  expect(result.completeCinemaPrograms).toBeUndefined();
  mockPages((date, call) => page(date, call === 1 ? slot() : ""));
  expect(
    (await getOmniplexMovies(900, "cork")).completeCinemaPrograms,
  ).toBeUndefined();
});

test("rejects ignored date switching rather than assigning yesterday's sessions to tomorrow", async () => {
  mockPages(() => page());
  await expect(getOmniplexMovies(900, "cork")).rejects.toThrow(
    "date switching",
  );
});

test("rejects missing, foreign, cross-venue and malformed booking URLs", async () => {
  for (const href of [
    "",
    "https://evil.example/booking/seats/cork/123",
    "/booking/seats/galway/123",
    "/booking/seats/cork/x",
    "/booking/seats/cork/123?bad=1",
  ]) {
    mockPages((date) => page(date, slot("123", "20:20", href)));
    await expect(getOmniplexMovies(900, "cork")).rejects.toThrow(
      "booking link",
    );
  }
});

test("invalid configuration performs no HTTP", async () => {
  const calls = mockPages();
  for (const slug of ["belfast", "../cork", "cork?x=1", "unknown", "Cork"]) {
    await expect(getOmniplexMovies(900, slug)).rejects.toThrow("configuration");
  }
  await expect(getOmniplexMovies(0, "cork")).rejects.toThrow("configuration");
  expect(calls).toHaveLength(0);
});

test("rejects malformed and DST-ambiguous/nonexistent times", async () => {
  for (const [day, time] of [
    ["2027-03-28", "01:30"],
    ["2027-10-31", "01:30"],
    ["2027-07-01", "25:00"],
    ["2027-02-30", "20:20"],
  ]) {
    mockPages(() => page(day, slot("123", time), [day ?? ""]));
    await expect(getOmniplexMovies(900, "cork")).rejects.toThrow(
      "Dublin session time",
    );
  }
});

test("rejects conflicting native IDs and missing film identity", async () => {
  mockPages((date) => page(date, slot("123", "20:20") + slot("123", "21:20")));
  await expect(getOmniplexMovies(900, "cork")).rejects.toThrow(
    "conflicting session",
  );
  mockPages((date) => page(date).replace('data-eventCode="09347447"', ""));
  await expect(getOmniplexMovies(900, "cork")).rejects.toThrow("film identity");
});

test("rejects empty, blocked and wrong-venue pages", async () => {
  for (const body of [
    "<html>Challenge</html>",
    page().replace('id="cork"', 'id="galway"'),
    page(dates[0], ""),
  ]) {
    mockPages(() => body);
    await expect(getOmniplexMovies(900, "cork")).rejects.toThrow("Omniplex");
  }
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async () => new Response("blocked", { status: 403 }), {
      preconnect: originalFetch.preconnect,
    }),
  );
  await expect(getOmniplexMovies(900, "cork")).rejects.toThrow("HTTP 403");
});

test("a later failed day does not return freshness or complete replacement coverage", async () => {
  let calls = 0;
  const request = async () => {
    if (++calls > 1) throw new Error("offline");
    return new Response(page());
  };
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(request, { preconnect: originalFetch.preconnect }),
  );
  await expect(getOmniplexMovies(900, "cork")).rejects.toThrow("offline");
});

// eslint-disable-next-line turbo/no-undeclared-env-vars -- Opt-in integration test only.
test.skipIf(process.env.OMNIPLEX_LIVE !== "1")(
  "live Cork public listings across advertised days",
  async () => {
    const result = await getOmniplexMovies(900, "cork");
    expect(result.movies.length).toBeGreaterThan(0);
    expect(result.showings.length).toBeGreaterThan(0);
    expect(
      new Set(result.showings.map((showing) => showing.sourceMetadata?.date))
        .size,
    ).toBeGreaterThan(1);
    expect(result.completeCinemaPrograms).toBeUndefined();
  },
  120_000,
);
