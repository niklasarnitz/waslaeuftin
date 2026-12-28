import { describe, expect, mock, test } from "bun:test";

import type { db as prismaDb } from "@waslaeuftin/db/client";
import {
  getScheduleDayRange,
  getScheduleDayShowingFilter,
  getScheduleTimeZone,
  withScheduleTimeZone,
} from "@waslaeuftin/api/internal/scheduleDay";
import { formatShowingTime, formatTime } from "@waslaeuftin/core/date";

// Web URLs name a day ("2026-09-29" parsed at Berlin midnight), the apps send
// noon UTC of the day. Both must select the same day everywhere.
const webDate = new Date("2026-09-28T22:00:00.000Z");
const appDate = new Date("2026-09-29T12:00:00.000Z");

await mock.module("@waslaeuftin/db/client", () => ({ db: {} }));

describe("scheduleDay", () => {
  test("the no-date cinema API returns all upcoming listed slots, not retained history", async () => {
    const now = Date.now();
    const fixtures = [
      { id: 1, dateTime: new Date("2000-01-01"), isListed: true },
      { id: 2, dateTime: new Date(now + 3_600_000), isListed: true },
      { id: 3, dateTime: new Date(now + 3_600_000), isListed: false },
      { id: 4, dateTime: new Date(now + 30 * 86_400_000), isListed: true },
    ];
    const db = {
      $queryRaw: () =>
        Promise.resolve([
          {
            id: 2,
            rawMovieName: "Fixture Film",
            runtime: 92,
            fallback: {
              overview: "<p>Film</p>",
              posterUrl: "https://example.org/poster.jpg",
              trailerUrl: "javascript:alert(1)",
              secret: "private",
            },
          },
        ]),
      cinema: {
        findMany: () => Promise.resolve([{ id: 10 }]),
        findFirst: (params: {
          include: {
            showings: {
              where: {
                isListed?: boolean;
                dateTime?: { gte: Date };
                OR?: { dateTime: { gte: Date; lt: Date } }[];
              };
            };
          };
        }) => {
          const where = params.include.showings.where;
          return Promise.resolve({
            id: 10,
            name: "Fixture Cinema",
            slug: "fixture",
            country: "GERMANY",
            city: { name: "Fixture City", slug: "fixture-city" },
            showings: fixtures
              .filter(
                (row) =>
                  (where.isListed === undefined ||
                    row.isListed === where.isListed) &&
                  (!where.dateTime || row.dateTime >= where.dateTime.gte) &&
                  (!where.OR ||
                    where.OR.some(
                      (clause) =>
                        row.dateTime >= clause.dateTime.gte &&
                        row.dateTime < clause.dateTime.lt,
                    )),
              )
              .map((row) => ({
                ...row,
                movie: {
                  id: 99,
                  name: "Fixture Film",
                  coverUrl: null,
                  tmdbMetadata: null,
                },
              })),
          });
        },
      },
    } as unknown as typeof prismaDb;
    await mock.module("@waslaeuftin/api/internal/umami", () => ({
      getAnalyticsPlatform: () => undefined,
      getAnalyticsSource: () => "web",
      trackCinemaView: () => Promise.resolve(undefined),
      trackCityView: () => Promise.resolve(undefined),
      trackMobileEvent: () => Promise.resolve(undefined),
    }));
    const { cinemaRouter } =
      await import("@waslaeuftin/api/internal/router/cinema");
    const caller = cinemaRouter.createCaller({ db, headers: new Headers() });
    const result = await caller.getCinemaBySlug({ cinemaSlug: "fixture" });
    expect(result?.movies[0]?.coverUrl).toBe("https://example.org/poster.jpg");
    expect(result?.movies[0]?.providerMetadata).toMatchObject({
      overview: "Film",
      runtime: 92,
    });
    expect(JSON.stringify(result)).not.toMatch(/private|javascript:/);
    expect(
      result?.movies.flatMap((movie) => movie.showings.map((row) => row.id)),
    ).toEqual([2, 4]);
  });

  test("only selects listed showings for explicit days and today's programme", () => {
    for (const date of [webDate, appDate, undefined]) {
      const filter = getScheduleDayShowingFilter(date);
      expect(filter.isListed).toBe(true);
      expect(filter.OR).toBeDefined();
    }
  });

  test("maps countries to their time zones", () => {
    expect(getScheduleTimeZone("GERMANY")).toBe("Europe/Berlin");
    expect(getScheduleTimeZone("AUSTRIA")).toBe("Europe/Berlin");
    expect(getScheduleTimeZone("UNITED_KINGDOM")).toBe("Europe/London");
    expect(getScheduleTimeZone("IRELAND")).toBe("Europe/Dublin");
  });

  test("Dublin dates use English formatting and local summer midnight", () => {
    expect(formatShowingTime("2027-07-01T22:30Z", "Europe/Dublin")).toBe(
      "01/07 23:30",
    );
    expect(
      getScheduleDayRange(new Date("2027-07-01T12:00Z"), "Europe/Dublin"),
    ).toEqual({
      gte: new Date("2027-06-30T23:00Z"),
      lt: new Date("2027-07-01T23:00Z"),
    });
    const filter = getScheduleDayShowingFilter(appDate);
    expect(filter.OR?.[0]).toHaveProperty(
      "cinema.country.notIn",
      expect.arrayContaining(["IRELAND"]),
    );
    expect(filter.OR).toContainEqual({
      cinema: { country: "IRELAND" },
      dateTime: {
        gte: new Date("2026-09-28T23:00Z"),
        lt: new Date("2026-09-29T23:00Z"),
      },
    });
  });

  test("London days end at the next local midnight across both clock changes", () => {
    for (const [date, start, end] of [
      ["2027-03-28", "2027-03-28T00:00Z", "2027-03-28T23:00Z"],
      ["2027-10-31", "2027-10-30T23:00Z", "2027-11-01T00:00Z"],
    ] as const) {
      expect(
        getScheduleDayShowingFilter(new Date(`${date}T12:00Z`)).OR,
      ).toContainEqual({
        cinema: { country: "UNITED_KINGDOM" },
        dateTime: { gte: new Date(start), lt: new Date(end) },
      });
      expect(
        getScheduleDayShowingFilter(new Date(`${date}T12:00Z`)).OR,
      ).toContainEqual({
        cinema: { country: "IRELAND" },
        dateTime: { gte: new Date(start), lt: new Date(end) },
      });
    }
  });

  test("distinguishes repeated London showtimes only during the autumn overlap", () => {
    expect(formatTime("2027-10-31T00:30Z", "Europe/London")).toBe("01:30 BST");
    expect(formatTime("2027-10-31T01:30Z", "Europe/London")).toBe("01:30 GMT");
    expect(formatTime("2027-11-01T01:30Z", "Europe/London")).toBe("01:30");
    expect(formatTime("2027-10-31T00:30Z", "Europe/Dublin")).toBe("01:30 IST");
    expect(formatTime("2027-10-31T01:30Z", "Europe/Dublin")).toBe("01:30 GMT");
    expect(formatTime("2027-11-01T01:30Z", "Europe/Dublin")).toBe("01:30");
  });

  test("selects the day in the cinema's local time", () => {
    for (const date of [webDate, appDate]) {
      expect(getScheduleDayRange(date, "Europe/Berlin")).toEqual({
        gte: new Date("2026-09-28T22:00:00.000Z"),
        lt: new Date("2026-09-29T22:00:00.000Z"),
      });
      expect(getScheduleDayRange(date, "Europe/London")).toEqual({
        gte: new Date("2026-09-28T23:00:00.000Z"),
        lt: new Date("2026-09-29T23:00:00.000Z"),
      });
    }
  });

  test("adds the cinema's time zone to its showings", () => {
    const dateTime = new Date("2026-12-15T19:00:00.000Z");

    expect(withScheduleTimeZone([{ id: 1, dateTime }], "GERMANY")).toEqual([
      { id: 1, dateTime, timeZone: "Europe/Berlin" },
    ]);
  });
});
