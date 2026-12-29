import { expect, test } from "bun:test";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { renderToStaticMarkup } from "react-dom/server";

import { CinemaMovies } from "@waslaeuftin/components/CinemaMovies";
import { MovieCard } from "@waslaeuftin/components/movie-listing/MovieCard";
import { NearbyScreenings } from "@waslaeuftin/components/movie-listing/NearbyScreenings";
import { ScreeningFilters } from "@waslaeuftin/components/movie-listing/ScreeningFilters";
import { ScreeningTimeline } from "@waslaeuftin/components/movie-listing/ScreeningTimeline";
import {
  FinishTimeNote,
  ShowingTimePill,
} from "@waslaeuftin/components/movie-listing/ShowingTimePill";
import { MoviesByCinemaList } from "@waslaeuftin/components/MoviesByCinemaList";
import { ProgrammeBreadcrumbs } from "@waslaeuftin/components/ProgrammeBreadcrumbs";
import { ProgrammeFreshness } from "@waslaeuftin/components/ProgrammeFreshness";
import { DatePicker } from "@waslaeuftin/components/ui/date-picker";
import {
  programmeDayLabel,
  programmeTitle,
} from "@waslaeuftin/helpers/programme";
import { EnglishContext } from "@waslaeuftin/lib/language";

const now = new Date("2027-07-01T22:30:00Z");
const countries = ["GERMANY", "AUSTRIA", "UNITED_KINGDOM"];

test.each([true, false])(
  "redesigned ticket details translate without changing status rules or source notes (English: %s)",
  (english) => {
    for (const compact of [true, false]) {
      const html = renderToStaticMarkup(
        <EnglishContext value={english}>
          <ShowingTimePill
            compact={compact}
            movieName="Original title"
            cinemaName="Cinema"
            runtime={120}
            showing={{
              id: 123,
              dateTime: now,
              timeZone: "Europe/London",
              bookingUrl: "https://tickets.example/123",
              tags: ["OV", "Englisch"],
              showingAdditionalData: [
                "Online buchbar",
                "Ausverkauft",
                "Rollstuhlplätze",
                "Audiodeskription",
                "Hörschleife",
                "Saal 2",
                "Original provider note",
              ],
            }}
          />
          <FinishTimeNote />
        </EnglishContext>,
      );
      expect(html).toContain('href="https://tickets.example/123"');
      expect(html).toContain(
        english ? ">Sold out</span>" : ">Ausverkauft</span>",
      );
      expect(html).not.toContain(
        english ? ">Bookable online</span>" : ">Online buchbar</span>",
      );
      expect(html).toContain(english ? "until approx. 01:30" : "bis ca. 01:30");
      expect(html).toContain(english ? "(+1 day)" : "(+1 Tag)");
      expect(html).toContain(
        english ? "excluding adverts and breaks" : "ohne Werbung und Pausen",
      );
      expect(html).toContain(
        english
          ? "Accessibility: Wheelchair spaces · Audio description · Hearing loop"
          : "Barrierefreiheit: Rollstuhlplätze · Audiodeskription · Hörschleife",
      );
      expect(html).toContain("Saal 2");
      expect(html).toContain("Original provider note");
      if (compact) {
        expect(html).toContain('popover="auto"');
        expect(html).toContain(
          `aria-label="${english ? "Close" : "Schließen"}"`,
        );
      } else expect(html).toContain("<summary");
    }
  },
);

test.each([true, false])(
  "filter selections keep canonical IDs while labels translate (English: %s)",
  (english) => {
    const html = renderToStaticMarkup(
      <EnglishContext value={english}>
        <ScreeningFilters
          selected={["OV", "Rollstuhlplätze", "Online buchbar"]}
          toggle={() => {}}
        />
      </EnglishContext>,
    );
    const selected = [
      ...html.matchAll(
        /<button[^>]*aria-pressed="true"[^>]*>([^<]+)<\/button>/g,
      ),
    ].map((match) => match[1]);
    expect(selected).toEqual(
      english
        ? ["Original version", "Wheelchair spaces", "Bookable online"]
        : ["OV", "Rollstuhlplätze", "Online buchbar"],
    );
    expect(html).toContain(english ? "Picture &amp; sound" : "Bild &amp; Ton");
    expect(html).toContain(
      english ? "Tickets · last update" : "Tickets · letzter Abruf",
    );
  },
);

test.each([true, false])(
  "timeline and nearby alternatives preserve venue hours, links and disclosure (English: %s)",
  (english) => {
    const movie = {
      movieId: 7,
      name: "Original title",
      coverUrl: null,
      showingsCount: 1,
      cinemas: [
        {
          cinema: { id: 42, name: "Cinema", slug: "cinema", distanceKm: 3 },
          showings: [{ id: 123, dateTime: now, timeZone: "Europe/London" }],
        },
      ],
    };
    const html = renderToStaticMarkup(
      <EnglishContext value={english}>
        <ScreeningTimeline movies={[movie]} date="2027-07-01" />
        <NearbyScreenings film={movie} expanded date="2027-07-01" />
      </EnglishContext>,
    );
    expect(html).toContain('id="programm-23-uhr"');
    expect(html).toContain(english ? ">23:00</h3>" : ">23 Uhr</h3>");
    expect(html).toContain(
      english ? "1 other cinema nearby" : "1 anderes Kino in der Nähe",
    );
    expect(html).toContain(english ? "Straight-line distance" : "Luftlinie");
    expect(html).toContain('href="/cinema/cinema/42?date=2027-07-01"');
    expect(html).toContain('href="/movie/7?date=2027-07-01"');
  },
);

test.each([true, false])(
  "programme day labels keep local days independently of UI language (English: %s)",
  (english) => {
    for (const country of countries) {
      const uk = country === "UNITED_KINGDOM";
      expect(programmeDayLabel("2027-07-02", country, now, true, english)).toBe(
        uk ? (english ? "tomorrow" : "morgen") : english ? "today" : "heute",
      );
      expect(
        programmeTitle("City", "2027-07-02", now, country, english),
      ).toContain(
        uk
          ? english
            ? "on 2 July 2027"
            : "am 02.07.2027"
          : english
            ? "today"
            : "heute",
      );
      expect(programmeDayLabel("2027-08-03", country, now, true, english)).toBe(
        english ? "on 3 August 2027" : "am 03.08.2027",
      );
    }
  },
);

test.each([true, false])(
  "ticket labels translate but retain cinema-local times and source tags (English: %s)",
  (english) => {
    for (const timeZone of [
      "Europe/Berlin",
      "Europe/Vienna",
      "Europe/London",
    ]) {
      const html = renderToStaticMarkup(
        <EnglishContext value={english}>
          <ShowingTimePill
            showing={{
              id: 1,
              dateTime: now,
              timeZone,
              bookingUrl: null,
              tags: ["OV", "OmU", "Englisch"],
              showingAdditionalData: ["Saal 2", "Deutsche Untertitel"],
            }}
            movieName="Original title"
            cinemaName="Cinema name"
          />
        </EnglishContext>,
      );
      expect(html).toContain(
        english
          ? "Online booking unavailable"
          : "Onlinebuchung nicht verfügbar",
      );
      expect(html).toContain(
        english ? "Showing information" : "Vorstellungsinformationen",
      );
      expect(html).toContain(timeZone === "Europe/London" ? "23:30" : "00:30");
      expect(html).toContain(
        timeZone === "Europe/London"
          ? english
            ? "01/07 23:30"
            : "01.07. 23:30"
          : english
            ? "02/07 00:30"
            : "02.07. 00:30",
      );
      expect(html).toContain(
        timeZone === "Europe/London"
          ? english
            ? "Thursday, 1 July 2027"
            : "Donnerstag, 1. Juli 2027"
          : english
            ? "Friday, 2 July 2027"
            : "Freitag, 2. Juli 2027",
      );
      for (const source of ["OV", "OmU", "Saal 2", "Deutsche Untertitel"])
        expect(html).toContain(source);
      expect(html).toContain(english ? "English" : "Englisch");
    }
  },
);

test.each([true, false])(
  "cinema listing links describe general listings, not direct bookings (English: %s)",
  (english) => {
    const html = renderToStaticMarkup(
      <EnglishContext value={english}>
        <ShowingTimePill
          showing={{
            id: 1,
            dateTime: now,
            timeZone: "Europe/London",
            bookingUrl: "https://www.picturehouses.com/cinema/test",
          }}
          movieName="Film"
          cinemaName="Cinema"
        />
      </EnglishContext>,
    );
    expect(html).toContain(
      english ? "View cinema listings for" : "Kinoprogramm für",
    );
    expect(html).not.toContain(english ? "Book tickets for" : "Tickets für");
  },
);

test.each([true, false])(
  "age ratings and movie metadata are not translated with the UI (English: %s)",
  (english) => {
    for (const timeZone of [
      "Europe/Berlin",
      "Europe/London",
      "Europe/Rome",
      "Europe/Copenhagen",
    ]) {
      const html = renderToStaticMarkup(
        <EnglishContext value={english}>
          <MovieCard
            movie={{
              name: "Original title",
              coverUrl: null,
              showingsCount: 1,
              providerMetadata:
                timeZone === "Europe/Berlin"
                  ? undefined
                  : { certification: "12" },
              tmdbMetadata: {
                certification: "12",
                overview: "Original synopsis",
                runtime: 120,
              },
              nextShowing: { id: 1, dateTime: now, timeZone },
              cinemas: [
                {
                  cinema: { id: 1, name: "Cinema", slug: "cinema" },
                  showings: [{ id: 1, dateTime: now, timeZone }],
                },
              ],
            }}
          />
        </EnglishContext>,
      );
      expect(html).toContain("Original title");
      expect(html).toContain("Original synopsis");
      expect(html).toContain(english ? "1 showing" : "1 Vorstellung");
      expect(html).toContain(english ? "120 min" : "120 Min.");
      expect(html).toContain(
        timeZone === "Europe/London"
          ? english
            ? "Next at 01/07 23:30"
            : "Nächste um 01.07. 23:30"
          : english
            ? "Next at 02/07 00:30"
            : "Nächste um 02.07. 00:30",
      );
      if (timeZone === "Europe/Berlin") expect(html).toContain("FSK 12");
      else expect(html).not.toContain("FSK");
    }
  },
);

test.each([true, false])(
  "programme counts, filters, breadcrumbs and freshness use UI language (English: %s)",
  (english) => {
    for (const country of countries) {
      const city = {
        name: "City",
        slug: "city",
        movieMetadata: {},
        cinemas: [
          { id: 1, name: "Cinema", slug: "cinema", movies: [] },
          { id: 2, name: "Other cinema", slug: "other-cinema", movies: [] },
        ],
      };
      const html = renderToStaticMarkup(
        <NuqsTestingAdapter>
          <EnglishContext value={english}>
            <MoviesByCinemaList city={city} country={country} />
            <CinemaMovies
              country={country}
              cinema={{
                id: 1,
                name: "Cinema",
                slug: "cinema",
                city: { name: city.name, slug: city.slug },
                movies: [],
              }}
            />
            <ProgrammeBreadcrumbs english={english} city={city} />
            <ProgrammeFreshness
              english={english}
              country={country}
              updated={now}
              now={new Date("2027-07-01T22:40:00Z")}
            />
          </EnglishContext>
        </NuqsTestingAdapter>,
      );
      expect(html).toContain(
        english ? "2 cinemas listed" : "2 Kinos im Verzeichnis",
      );
      expect(html).toContain(
        english ? "Filter by cinema" : "Nach Kino filtern",
      );
      expect(html).toContain(english ? "Original version" : ">OV<");
      expect(html).toContain(
        english ? "No showings found" : "keine Vorstellungen gefunden",
      );
      expect(html).toContain(
        english ? "Cinema programme City" : "Kinoprogramm City",
      );
      expect(html).toContain(english ? "Programme updated:" : "Programmstand:");
      expect(html).toContain(country === "UNITED_KINGDOM" ? "23:30" : "00:30");
    }
  },
);

test.each([true, false])(
  "date pickers choose their formatting from UI language, not country (English: %s)",
  (english) => {
    for (const country of countries) {
      const html = renderToStaticMarkup(
        <EnglishContext value={english}>
          <DatePicker
            country={country}
            value={new Date(2099, 9, 7)}
            onChange={() => {}}
          />
        </EnglishContext>,
      );
      expect(html).toContain(
        english ? "Select date: 07/10/2099" : "Datum wählen: 07.10.2099",
      );
    }
  },
);
