import { beforeEach, expect, mock, test } from "bun:test";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { renderToStaticMarkup } from "react-dom/server";

import type { ListingCinemaEntry } from "@waslaeuftin/core";
import { EnglishContext } from "@waslaeuftin/lib/language";

let hidden = false;
mock.module("@waslaeuftin/hooks/useCinemaPreferences", () => ({
  useCinemaPreferences: () => ({
    preferences: { language: "any", pinnedIds: [] },
    exclusions: hidden ? [{ id: 1, name: "London Cinema" }] : [],
    toggleExclusion: () => {},
  }),
}));
mock.module("@waslaeuftin/components/movie-listing/CinemaShowingsCard", () => ({
  PinnedCinemaStar: () => null,
}));
mock.module("@waslaeuftin/components/movie-listing/ScreeningFilters", () => ({
  ScreeningFilters: () => null,
}));
mock.module("@waslaeuftin/components/movie-listing/ShowingTimePill", () => ({
  FinishTimeNote: () => null,
  ShowingTimePill: () => <span>Screening</span>,
}));

const { MovieWeek } =
  await import("@waslaeuftin/components/movie-listing/MovieWeek");
const entries: ListingCinemaEntry[] = [
  {
    cinema: { id: 1, name: "London Cinema", slug: "london-cinema" },
    showings: [
      {
        id: 1,
        // This is already Sunday in Berlin, but still Saturday in London.
        dateTime: new Date("2099-10-10T22:30:00Z"),
        timeZone: "Europe/London",
        bookingUrl: null,
        tags: [],
      },
    ],
  },
];
const render = (english: boolean, selection = entries) =>
  renderToStaticMarkup(
    <EnglishContext value={english}>
      <NuqsTestingAdapter>
        <MovieWeek
          movieName="Original title"
          days={["2099-10-10", "2099-10-11"]}
          entries={selection}
        />
      </NuqsTestingAdapter>
    </EnglishContext>,
  );

beforeEach(() => {
  hidden = false;
});

test.each([true, false])(
  "week table translates labels and retains venue-local days (English: %s)",
  (english) => {
    const html = render(english);
    expect(html).toContain(english ? "Local times" : "Ortszeiten");
    expect(html).toContain(
      english
        ? "Version, format, accessibility"
        : "Fassung, Format, Barrierefreiheit",
    );
    // German Intl punctuation differs between macOS and Linux.
    const saturday = html.search(english ? /Sat 10\/10/ : /Sa\.,? 10\.10\./);
    const sunday = html.search(english ? /Sun 11\/10/ : /So\.,? 11\.10\./);
    // The showing must belong to the first column, not the Berlin-local next day.
    expect(saturday).toBeGreaterThanOrEqual(0);
    expect(html.indexOf("Screening")).toBeGreaterThan(saturday);
    expect(html.indexOf("Screening")).toBeLessThan(sunday);
    expect(html).toContain(
      english ? "No showings listed" : "Keine Vorstellungen gelistet",
    );
  },
);

test.each([true, false])(
  "week hidden and empty states translate (English: %s)",
  (english) => {
    hidden = true;
    const html = render(english);
    expect(html).toContain(english ? "1 cinema hidden" : "1 Kino ausgeblendet");
    expect(html).toContain(
      english ? "Show London Cinema again" : "London Cinema wieder einblenden",
    );
    expect(html).toContain(
      english
        ? "All cinemas with showings are hidden."
        : "Alle Kinos mit Vorstellungen sind ausgeblendet.",
    );
    expect(render(english, [])).toContain(
      english
        ? "No showings in this selection."
        : "Keine Vorstellungen in dieser Auswahl.",
    );
  },
);
