import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { ScreeningFilters } from "@waslaeuftin/components/movie-listing/ScreeningFilters";
import { ShowingTimePill } from "@waslaeuftin/components/movie-listing/ShowingTimePill";
import { ProgrammeFreshness } from "@waslaeuftin/components/ProgrammeFreshness";
import { ProgrammeHighlights } from "@waslaeuftin/components/ProgrammeHighlights";
import {
  countryCalendarDate,
  parseProgrammeCalendarDate,
} from "@waslaeuftin/components/schedule-calendar";
import { scheduleDateKey } from "@waslaeuftin/core/date";
import { serializeCalendarDate } from "@waslaeuftin/helpers/calendarDate";
import {
  buildHighlights,
  parseProgrammeDate,
  programmeDayLabel,
  programmeTitle,
} from "@waslaeuftin/helpers/programme";
import { EnglishContext } from "@waslaeuftin/lib/language";

const showing = (date: string, country = "UNITED_KINGDOM") => ({
  dateTime: new Date(date),
  rawMovieName: "Film OV",
  showingAdditionalData: ["OV"],
  movie: { id: 1, name: "Film" },
  cinema: { id: 2, name: "Cinema", slug: "cinema", country },
});

describe("England programme days", () => {
  test.each(["2027-01-01T23:30:00Z", "2027-07-01T22:30:00Z"])(
    "uses London today instead of Berlin today at %s",
    (instant) => {
      const now = new Date(instant);
      const uk = serializeCalendarDate(
        countryCalendarDate(0, "UNITED_KINGDOM", now),
      );
      const de = serializeCalendarDate(countryCalendarDate(0, "GERMANY", now));
      expect(uk).toBe(instant.slice(0, 10));
      expect(de).not.toBe(uk);
      expect(
        serializeCalendarDate(countryCalendarDate(0, "AUSTRIA", now)),
      ).toBe(de);
      expect(
        programmeTitle("London", uk, now, "UNITED_KINGDOM", true),
      ).toContain("showtimes today");
      expect(programmeDayLabel(uk, "UNITED_KINGDOM", now, true, true)).toBe(
        "today",
      );
    },
  );

  test.each(["2027-03-28", "2027-10-31", "2027-12-31"])(
    "preserves explicit day %s and the old Berlin-midnight links",
    (day) => {
      expect(scheduleDateKey(parseProgrammeDate(day)!)).toBe(day);
      expect(serializeCalendarDate(parseProgrammeCalendarDate(day)!)).toBe(day);
    },
  );

  test("keeps a legacy ISO selection fixed rather than interpreting it as yesterday in London", () => {
    expect(scheduleDateKey(parseProgrammeDate("2027-07-01T22:00:00Z")!)).toBe(
      "2027-07-02",
    );
    expect(
      serializeCalendarDate(
        parseProgrammeCalendarDate("2027-07-01T22:00:00Z")!,
      ),
    ).toBe("2027-07-02");
    expect(parseProgrammeDate("2027-02-30T00:00:00Z")).toBeUndefined();
  });

  test("classifies each country's evening, midnight and seven-day horizon locally", () => {
    const now = new Date("2027-07-01T15:00:00Z");
    const result = buildHighlights(
      [
        showing("2027-07-01T16:30:00Z"), // 17:30 London, not evening yet
        showing("2027-07-01T17:00:00Z"),
        showing("2027-07-01T22:30:00Z"), // still today in London
        showing("2027-07-01T23:00:00Z"),
        showing("2027-07-08T23:00:00Z"), // outside horizon
      ],
      now,
    );
    expect(result.evening.count).toBe(2);
    expect(result.original.count).toBe(3);
    expect(result.upcoming.count).toBe(1);
    const german = buildHighlights(
      [showing("2027-07-01T22:30:00Z", "GERMANY")],
      now,
    );
    expect(german.evening.count).toBe(0);
    expect(german.upcoming.count).toBe(1);
  });

  test("renders English highlights with London-date links and programme freshness", () => {
    const now = new Date("2027-07-01T20:00:00Z");
    const highlights = buildHighlights([showing("2027-07-01T22:30:00Z")], now);
    const html = renderToStaticMarkup(
      <ProgrammeHighlights city="London" english highlights={highlights} />,
    );
    expect(html).toContain("Tonight in London");
    expect(html).toContain("date=2027-07-01");
    expect(html).not.toContain("date=2027-07-02");
    const freshness = renderToStaticMarkup(
      <ProgrammeFreshness
        english
        country="UNITED_KINGDOM"
        updated={new Date("2027-07-01T22:30:00Z")}
        now={new Date("2027-07-01T22:40:00Z")}
      />,
    );
    expect(freshness).toContain("Programme updated:");
    expect(freshness).toContain("1 Jul 2027 23:30");
  });

  test("renders English showing dates and unavailable-booking labels", () => {
    const html = renderToStaticMarkup(
      <EnglishContext value={true}>
        <ShowingTimePill
          showing={{
            id: 1,
            dateTime: "2027-07-01T22:30:00Z",
            timeZone: "Europe/London",
            bookingUrl: null,
          }}
          movieName="Film"
          cinemaName="Cinema"
        />
      </EnglishContext>,
    );
    expect(html).toContain("Thursday, 1 July 2027");
    expect(html).toContain("Online booking unavailable");
    expect(html).not.toContain("Uhr");
  });

  test("translates UK filter labels without changing the original filter identifiers", () => {
    const html = renderToStaticMarkup(
      <EnglishContext value={true}>
        <ScreeningFilters selected={["OV", "OmU"]} toggle={() => {}} />
      </EnglishContext>,
    );
    expect(html).toContain("Original version");
    expect(html).toContain("Subtitled original");
    expect(html).toContain("Wheelchair spaces");
    expect(html).not.toContain(">OmU<");
    expect(html).not.toContain(">OV<");
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
  });
});
