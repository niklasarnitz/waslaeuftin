import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { ListingShowing } from "@waslaeuftin/core";
import { CinemaShowingsCard } from "@waslaeuftin/components/movie-listing/CinemaShowingsCard";
import { MovieWeek } from "@waslaeuftin/components/movie-listing/MovieWeek";
import { ShowingTimePill } from "@waslaeuftin/components/movie-listing/ShowingTimePill";

const showing: ListingShowing = {
  id: 1,
  dateTime: "2099-12-27T19:00:00Z",
  timeZone: "Europe/Berlin",
  bookingUrl: "https://tickets.example/1",
  tags: ["OV"],
  showingAdditionalData: [],
};
const cinema = { id: 42, slug: "mitte", name: "Kino Mitte" };
const note = "ohne Werbung und Pausen.";

const pill = (
  overrides: Partial<ListingShowing>,
  runtime?: number | null,
  compact = false,
) =>
  renderToStaticMarkup(
    <ShowingTimePill
      compact={compact}
      showing={{ ...showing, ...overrides }}
      movieName="Dune"
      cinemaName="Kino Mitte"
      runtime={runtime}
    />,
  );

test.each([
  ["same day", "2099-12-27T19:00:00Z", "Europe/Berlin", 155, "22:35", false],
  ["past midnight", "2099-12-31T22:00:00Z", "Europe/Berlin", 95, "00:35", true],
  ["at midnight", "2099-12-27T21:30:00Z", "Europe/Berlin", 90, "00:00", true],
  // Still the same day in London, although Berlin is already past midnight.
  ["cinema zone", "2099-12-27T21:30:00Z", "Europe/London", 100, "23:10", false],
  // 01:30 CET + 60 min skips 02:00–03:00.
  ["spring DST", "2027-03-28T00:30:00Z", "Europe/Berlin", 60, "03:30", false],
  // 01:30 CEST + 120 min repeats 02:00–03:00.
  ["autumn DST", "2027-10-30T23:30:00Z", "Europe/Berlin", 120, "02:30", false],
])(
  "finish time: %s",
  (_name, dateTime, timeZone, runtime, expected, nextDay) => {
    for (const compact of [false, true]) {
      const html = pill({ dateTime, timeZone }, runtime, compact);
      expect(html).toContain(`>bis ca. ${expected}<`);
      expect(html.includes("(+1 Tag)")).toBe(nextDay);
      expect(html).toContain(
        `Ende ca. ${expected} Uhr${nextDay ? " am Folgetag" : ""} (geschätzt, ohne Werbung und Pausen)`,
      );
      expect(html).toContain('href="https://tickets.example/1"');
      expect(html).toContain(">OV</span>");
    }
  },
);

test("unknown runtimes show only the start, unbookable showings still get a finish", () => {
  for (const runtime of [undefined, null, 0, -5]) {
    const html = pill({}, runtime);
    expect(html).toContain("20:00");
    expect(html).not.toContain("ca.");
    expect(html).not.toContain("Werbung");
  }
  const html = pill({ bookingUrl: null }, 155);
  expect(html).toContain("bis ca. 22:35");
  expect(html).not.toContain("<a ");
});

test("cards and the weekly grid pass the runtime on; only the grid explains it, once", () => {
  const entry = { cinema, showings: [showing, { ...showing, id: 2 }] };
  for (const [notes, render] of [
    [
      0,
      (runtime?: number | null) => (
        <CinemaShowingsCard
          cinemaEntry={entry}
          movieName="Dune"
          runtime={runtime}
        />
      ),
    ],
    [
      1,
      (runtime?: number | null) => (
        <MovieWeek
          movieName="Dune"
          days={["2099-12-27"]}
          entries={[entry]}
          runtime={runtime}
        />
      ),
    ],
  ] as const) {
    const html = renderToStaticMarkup(render(155));
    expect(html.split(">bis ca. 22:35<")).toHaveLength(3);
    expect(html.split(note)).toHaveLength(notes + 1);
    for (const runtime of [null, 0, -5])
      expect(renderToStaticMarkup(render(runtime))).not.toContain("Werbung");
  }
});
