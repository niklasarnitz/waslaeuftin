import { describe, expect, test } from "bun:test";

import {
  groupMoviesByTitle,
  isShowingMatchingFilters,
} from "@waslaeuftin/core";
import {
  parseReminderNotificationData,
  REMINDER_DELIVERY_LABELS,
} from "@waslaeuftin/expo/utils/reminder-notification";
import {
  groupShowingDays,
  parseScheduleDate,
  scheduleDateKey,
} from "@waslaeuftin/expo/utils/schedule-date";

describe("Berlin programme dates", () => {
  test.each(["2028-02-29", "2026-03-29", "2026-10-25", "2026-12-31"])(
    "round-trips %s without a device timezone shift",
    (value) => {
      expect(scheduleDateKey(parseScheduleDate(value))).toBe(value);
    },
  );

  test.each([
    undefined,
    "",
    "invalid",
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "2026-1-01",
    "2026-12-26T00:00:00Z",
  ])("rejects invalid date %s", (value) => {
    expect(parseScheduleDate(value)).toBeUndefined();
  });

  test("uses Berlin midnight, including summer time", () => {
    expect(scheduleDateKey("2026-07-01T22:05:00Z")).toBe("2026-07-02");
    expect(scheduleDateKey("2026-12-26T23:05:00Z")).toBe("2026-12-27");
  });

  test("keeps equal times on different days and all parallel variants", () => {
    const showings = [
      { id: 3, dateTime: "2026-12-27T19:00:00Z" },
      {
        id: 2,
        dateTime: "2026-12-26T19:00:00Z",
        showingAdditionalData: ["OV"],
      },
      {
        id: 1,
        dateTime: "2026-12-26T19:00:00Z",
        showingAdditionalData: ["3D"],
      },
    ];
    const days = groupShowingDays(showings);
    expect(days.map(([day]) => day)).toEqual(["2026-12-26", "2026-12-27"]);
    expect(
      days.map(([, group]) => group.showings.map((showing) => showing.id)),
    ).toEqual([[2, 1], [3]]);
    expect(days[0]?.[1].label).toContain("26. Dezember 2026");
    expect(showings[0]?.id).toBe(3);
  });

  test("groups by the cinema timezone instead of UTC", () => {
    const days = groupShowingDays([
      { id: 1, dateTime: "2026-12-26T23:30:00Z", timeZone: "Europe/Berlin" },
    ]);
    expect(days[0]?.[0]).toBe("2026-12-27");
  });
});

describe("Expo programme identity and filters", () => {
  test("keeps remakes separate while grouping the same movie across cinemas", () => {
    const movie = (movieId, showingId) => ({
      movieId,
      name: "Dune",
      coverUrl: null,
      showings: [{ id: showingId, dateTime: "2099-12-26T19:00:00Z" }],
    });
    const movies = groupMoviesByTitle([
      {
        id: 1,
        slug: "mitte",
        name: "Kino Berlin",
        movies: [movie(11, 1), movie(12, 2)],
      },
      { id: 2, slug: "mitte", name: "Kino Bonn", movies: [movie(11, 3)] },
    ]);
    expect(movies).toHaveLength(2);
    expect(
      movies
        .find((item) => item.movieId === 11)
        ?.cinemas.map(({ cinema }) => cinema.id),
    ).toEqual([1, 2]);
    expect(movies.find((item) => item.movieId === 12)?.showingsCount).toBe(1);
  });

  test.each([
    [["IMAX 3D"], ["IMAX", "3D"], true],
    [["IMAX"], ["3D"], false],
    [["OV"], ["OmU"], false],
    [["OmU"], ["OV"], false],
    [["OmU"], ["OmU"], true],
  ])("uses shared tag matching for %j / %j", (tags, selectedTags, expected) => {
    expect(
      isShowingMatchingFilters(
        "2099-12-26T19:00:00Z",
        tags,
        { selectedTags, timeWindow: "all" },
        "Europe/Berlin",
      ),
    ).toBe(expected);
  });
});

describe("reminder notification compatibility", () => {
  test.each(["UNKNOWN", "FAILED", "INVALID"])(
    "does not label %s as waiting for a programme",
    (state) => {
      expect(REMINDER_DELIVERY_LABELS[state]).toBeTruthy();
      expect(REMINDER_DELIVERY_LABELS[state]).not.toContain("sobald");
    },
  );

  test("distinguishes provider acceptance from confirmed delivery", () => {
    expect(REMINDER_DELIVERY_LABELS.ACCEPTED).toContain("noch nicht bestätigt");
    expect(REMINDER_DELIVERY_LABELS.DELIVERED).toContain("bestätigt");
  });

  test("still accepts the installed-app payload", () => {
    expect(
      parseReminderNotificationData({
        type: "reminder",
        tmdbMovieId: 123,
        movieName: "Film",
      }),
    ).toMatchObject({ tmdbMovieId: 123, movieName: "Film" });
  });

  test("preserves the matched cinema and Berlin day even without GPS", () => {
    expect(
      parseReminderNotificationData({
        type: "reminder",
        tmdbMovieId: "123",
        movieName: "Film",
        cinemaId: 42,
        cinemaSlug: "mitte",
        date: "2026-12-27",
      }),
    ).toEqual({
      type: "reminder",
      tmdbMovieId: 123,
      movieName: "Film",
      cinemaId: 42,
      cinemaSlug: "mitte",
      date: "2026-12-27",
    });
  });

  test.each([0, -1, 1.5, "invalid", undefined])(
    "rejects malformed movie identity %s",
    (tmdbMovieId) => {
      expect(
        parseReminderNotificationData({ type: "reminder", tmdbMovieId }),
      ).toBeNull();
    },
  );

  test("does not turn malformed optional context into valid identity or date", () => {
    const parsed = parseReminderNotificationData({
      type: "reminder",
      tmdbMovieId: 1,
      cinemaId: -3,
      cinemaSlug: "",
      date: "2026-02-29",
    });
    expect(parsed?.cinemaId).toBeUndefined();
    expect(parsed?.cinemaSlug).toBeUndefined();
    expect(parsed?.date).toBeUndefined();
    expect(parsed?.movieName).toBe("Film");
  });
});
