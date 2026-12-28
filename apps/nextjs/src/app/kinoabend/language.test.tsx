import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { ShortlistButton } from "@waslaeuftin/components/movie-listing/ShortlistButton";
import { EnglishContext } from "@waslaeuftin/lib/language";

import type { Slot } from "./Screening";
import { pollDetails, pollError, pollStatus } from "./language";
import { dateLabel, Screening } from "./Screening";

const slot: Slot = {
  id: 1,
  dateTime: new Date("2027-07-01T22:30:00Z"),
  timeZone: "Europe/London",
  movie: "Original film title",
  movieId: 2,
  cinemaId: 3,
  tmdbId: null,
  genres: "Komödie",
  tags: ["OV", "Englisch"],
  showingAdditionalData: ["Saal 2"],
  runtime: 120,
  venue: "Original cinema name",
  status: null,
  details: "OV · Englisch · Saal 2 · Eintritt frei",
  bookingUrl: "https://example.com/tickets",
};

test.each([true, false])(
  "poll screenings localize labels and calendar notes, not source data (English: %s)",
  (english) => {
    for (const timeZone of [
      "Europe/London",
      "Europe/Berlin",
      "Europe/Vienna",
    ]) {
      const html = renderToStaticMarkup(
        <EnglishContext value={english}>
          <Screening s={{ ...slot, timeZone }} />
        </EnglishContext>,
      );
      expect(html).toContain(
        dateLabel(english, timeZone).format(slot.dateTime),
      );
      expect(html).toContain(timeZone === "Europe/London" ? "23:30" : "00:30");
      expect(html).toContain(english ? "Calendar" : "Kalender");
      expect(html).toContain(english ? "English" : "Englisch");
      expect(html).toContain(english ? "Free admission" : "Eintritt frei");
      expect(html).toContain("Saal 2");
      expect(html).toContain(slot.movie);
      expect(html).toContain(slot.venue);
      const calendarUrl = html.match(/href="(data:text\/calendar[^\"]+)"/)?.[1];
      expect(calendarUrl).toBeDefined();
      const calendar = decodeURIComponent(calendarUrl ?? "");
      expect(calendar).toContain("DTSTART:20270701T223000Z");
      expect(calendar).toContain("DURATION:PT120M");
      expect(calendar).toContain(
        english
          ? "Estimated end time excludes adverts and intervals."
          : "Endzeit geschätzt ohne Werbung und Pausen.",
      );
      expect(html.includes(" Uhr")).toBe(!english);
    }
  },
);

test.each([true, false])(
  "unavailable screenings localize status and offer no actions (English: %s)",
  (english) => {
    for (const status of ["Vergangen", "Nicht mehr gelistet", "Ausverkauft"]) {
      const html = renderToStaticMarkup(
        <EnglishContext value={english}>
          <Screening s={{ ...slot, status }} />
        </EnglishContext>,
      );
      expect(html).toContain(pollStatus(status, english));
      expect(html).not.toContain("data:text/calendar");
      expect(html).not.toContain(slot.bookingUrl ?? "");
    }
  },
);

test("poll errors translate known failures and give an English fallback for validation errors", () => {
  const message = "Die Abstimmung hat sich geändert. Bitte neu laden.";
  expect(pollError(message, false)).toBe(message);
  expect(pollError(message, true)).toBe("The poll has changed. Please reload.");
  expect(pollError("Ungültiger Verwaltungslink.", true)).toBe(
    "Invalid management link.",
  );
  expect(pollError("Stimmen haben sich geändert. Bitte neu laden.", true)).toBe(
    "Votes have changed. Please reload.",
  );
  expect(pollError("Unknown transport error", true)).toBe(
    "Something went wrong. Please reload and try again.",
  );
  expect(pollDetails("IMAX · ab 9,50 € · Original room name", true)).toBe(
    "IMAX · from 9,50 € · Original room name",
  );
});

test.each([true, false])(
  "shortlist controls translate accessible labels without changing links (English: %s)",
  (english) => {
    const html = renderToStaticMarkup(
      <EnglishContext value={english}>
        <ShortlistButton
          showingId={42}
          dateTime="2099-01-01T18:00Z"
          description="Original title"
          compact={false}
        />
      </EnglishContext>,
    );
    expect(html).toContain(
      english
        ? "Cinema night: select Original title"
        : "Kinoabend: Original title auswählen",
    );
    expect(html).toContain(
      english ? "Add to cinema night" : "Zum Kinoabend hinzufügen",
    );
    expect(html).toContain('aria-pressed="false"');
  },
);
