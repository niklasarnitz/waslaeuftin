import { afterEach, expect, mock, setSystemTime, test } from "bun:test";

const cityMovies = mock(async (_input: { date?: Date }) => null);
const cinemaMovies = mock(async (_input: { date?: Date }) => null);
const findShowings = mock(
  async (_input: { where: { dateTime: { lt: Date } } }) => [],
);

mock.module("@waslaeuftin/trpc/server", () => ({
  api: {
    cities: { getCityMoviesAndShowingsBySlug: cityMovies },
    cinemas: { getCinemaBySlug: cinemaMovies },
  },
}));
mock.module("@waslaeuftin/db/client", () => ({
  db: {
    city: { findUnique: async () => ({ country: "UNITED_KINGDOM" }) },
    cinema: { findUnique: async () => ({ country: "UNITED_KINGDOM" }) },
    showing: { findMany: findShowings },
  },
}));

const { cityProgramme, cinemaProgramme, cityHighlights } =
  await import("@waslaeuftin/helpers/programmeData");

afterEach(() => setSystemTime());

test("default city and cinema queries use London today; explicit and legacy links stay fixed", async () => {
  setSystemTime(new Date("2027-07-01T22:30:00Z"));
  await cityProgramme("london");
  await cinemaProgramme(1, "london-cinema");
  expect(cityMovies.mock.lastCall?.[0].date?.toISOString()).toBe(
    "2027-07-01T12:00:00.000Z",
  );
  expect(cinemaMovies.mock.lastCall?.[0].date?.toISOString()).toBe(
    "2027-07-01T12:00:00.000Z",
  );
  for (const date of ["2027-03-28", "2027-03-27T23:00:00Z"]) {
    await cityProgramme("london", date);
    await cinemaProgramme(1, "london-cinema", date);
    expect(cityMovies.mock.lastCall?.[0].date?.toISOString()).toBe(
      "2027-03-28T12:00:00.000Z",
    );
    expect(cinemaMovies.mock.lastCall?.[0].date?.toISOString()).toBe(
      "2027-03-28T12:00:00.000Z",
    );
  }
});

test("highlights cache separates zones and refreshes at London midnight before the minute TTL", async () => {
  setSystemTime(new Date("2027-07-01T22:59:50Z"));
  const cinemas = [{ lastFetchedAt: new Date("2027-07-01T20:00:00Z") }];
  const first = await cityHighlights(412, cinemas, "UNITED_KINGDOM");
  expect(findShowings.mock.lastCall?.[0].where.dateTime.lt.toISOString()).toBe(
    "2027-07-08T23:00:00.000Z",
  );
  const count = findShowings.mock.calls.length;
  expect(await cityHighlights(412, cinemas, "UNITED_KINGDOM")).toBe(first);
  expect(findShowings.mock.calls.length).toBe(count);
  await cityHighlights(412, cinemas, "GERMANY");
  expect(findShowings.mock.calls.length).toBe(count + 1);
  expect(findShowings.mock.lastCall?.[0].where.dateTime.lt.toISOString()).toBe(
    "2027-07-09T22:00:00.000Z",
  );
  setSystemTime(new Date("2027-07-01T23:00:01Z"));
  await cityHighlights(412, cinemas, "UNITED_KINGDOM");
  expect(findShowings.mock.calls.length).toBe(count + 2);
  expect(findShowings.mock.lastCall?.[0].where.dateTime.lt.toISOString()).toBe(
    "2027-07-09T23:00:00.000Z",
  );
});
