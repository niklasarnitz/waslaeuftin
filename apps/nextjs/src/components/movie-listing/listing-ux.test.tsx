import { expect, test } from "bun:test";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { renderToStaticMarkup } from "react-dom/server";
import { useForm } from "react-hook-form";

import type { ListingCinemaEntry, ListingShowing } from "@waslaeuftin/core";
import { InputFormField } from "@waslaeuftin/components/input-form-field";
import { CinemaFilterBar } from "@waslaeuftin/components/movie-listing/CinemaFilterBar";
import { CinemaShowingsCard } from "@waslaeuftin/components/movie-listing/CinemaShowingsCard";
import { MovieCard } from "@waslaeuftin/components/movie-listing/MovieCard";
import { MovieWeek } from "@waslaeuftin/components/movie-listing/MovieWeek";
import { ScreeningTimeline } from "@waslaeuftin/components/movie-listing/ScreeningTimeline";
import { ShowingTimePill } from "@waslaeuftin/components/movie-listing/ShowingTimePill";
import { MoviesByCinemaList } from "@waslaeuftin/components/MoviesByCinemaList";
import { ShowingFilterBar } from "@waslaeuftin/components/ShowingFilterBar";
import { Form } from "@waslaeuftin/components/ui/form";
import { useProgramme } from "@waslaeuftin/hooks/useProgramme";
import { EnglishContext } from "@waslaeuftin/lib/language";

const showing: ListingShowing = {
  id: 1,
  dateTime: "2099-12-27T19:00:00Z",
  timeZone: "Europe/Berlin",
  bookingUrl: "https://tickets.example/1",
  tags: ["OV", "3D"],
  showingAdditionalData: ["Saal 2"],
};

const entry: ListingCinemaEntry = {
  cinema: {
    id: 42,
    slug: "mitte",
    name: "Kino Mitte",
    city: { slug: "berlin", name: "Berlin" },
  },
  showings: Array.from({ length: 7 }, (_, index) => ({
    ...showing,
    id: index + 1,
    bookingUrl: `https://tickets.example/${index + 1}`,
  })),
};

test("all seven tickets remain reachable and listing links retain date and cinema identity", () => {
  const html = renderToStaticMarkup(
    <CinemaShowingsCard
      cinemaEntry={entry}
      movieName="Dune"
      date="2099-12-27"
    />,
  );
  for (let index = 1; index <= 7; index++)
    expect(html).toContain(`href="https://tickets.example/${index}"`);
  expect(html).toContain('href="/cinema/mitte/42?date=2099-12-27"');
  expect(html).toContain('href="/city/berlin?date=2099-12-27"');
  expect(html).not.toContain("overflow-x-auto");
});

test("missing booking URLs are not links and ticket names identify date, cinema and variant", () => {
  const available = renderToStaticMarkup(
    <ShowingTimePill
      showing={showing}
      movieName="Dune"
      cinemaName="Kino Mitte"
    />,
  );
  const label = available.match(/aria-label="(Tickets[^"]+)"/)?.[1];
  expect(label).toContain("Dune, Kino Mitte");
  expect(label).toContain("27. Dezember 2099");
  expect(label).toContain("20:00 Uhr");
  expect(label).toContain("OV");
  expect(label).toContain("3D");
  expect(label).toContain("Saal 2");
  const ticket = available.match(/<a\b[^>]*>[\s\S]*?<\/a>/)?.[0];
  expect(ticket).not.toContain("<button");
  expect(available).toContain(
    '<summary aria-label="Vorstellungsinformationen: Dune',
  );
  expect(ticket).not.toContain("<summary");
  for (const bookingUrl of [null, "", "   "]) {
    const unavailable = renderToStaticMarkup(
      <ShowingTimePill
        showing={{ ...showing, bookingUrl }}
        movieName="Dune"
        cinemaName="Kino Mitte"
      />,
    );
    expect(unavailable).not.toContain("<a ");
    expect(unavailable).not.toContain('href="#"');
    expect(unavailable).toContain("Kein Buchungslink");
  }
});

test.each([
  ["https://www.odeoncinemas.ie/cinemas/coolock/", true],
  ["https://odeoncinemas.ie/cinemas/naas/", true],
  ["https://www.cineworld.ie/", true],
  ["https://moviesatswords.admit-one.eu/?p=tickets&perfCode=355379", false],
] as const)(
  "Irish ticket links describe their destination: %s",
  (bookingUrl, listing) => {
    const html = renderToStaticMarkup(
      <EnglishContext value={true}>
        <ShowingTimePill
          showing={{ ...showing, timeZone: "Europe/Dublin", bookingUrl }}
          movieName="Dune"
          cinemaName="Dublin"
        />
      </EnglishContext>,
    );
    expect(html).toContain(
      listing ? "View cinema listings for" : "Check tickets for",
    );
    expect(html.includes(">Cinema listings<")).toBe(listing);
  },
);

test("a link is not availability; sold-out screenings still link to the cinema", () => {
  for (const compact of [true, false]) {
    const render = (showingAdditionalData: string[]) =>
      renderToStaticMarkup(
        <ShowingTimePill
          compact={compact}
          showing={{ ...showing, showingAdditionalData }}
          movieName="Dune"
          cinemaName="Mitte"
        />,
      );
    expect(render([])).toContain("Verfügbarkeit unbekannt");
    expect(render([])).toContain("Preis: keine Angabe");
    const html = render([
      "Online buchbar",
      "Ausverkauft",
      "Ticketpreis: ab 9,49 €",
    ]);
    expect(html).toContain('href="https://tickets.example/1"');
    expect(html).toContain(">Ausverkauft</span>");
    expect(html).not.toContain("Online buchbar");
    expect(html).toContain(">ab 9,49 €</span>");
  }
});

test("screening details distinguish app information from confirmed assistance", () => {
  const details = (showingAdditionalData: string[]) =>
    renderToStaticMarkup(
      <ShowingTimePill
        showing={{ ...showing, showingAdditionalData, bookingUrl: null }}
        movieName="Dune"
        cinemaName="Kino Mitte"
      />,
    );
  const known = details(["Kino 02 iSense", "GRETA APP", "Freie Platzwahl"]);
  expect(known).toContain(">Kino 02 iSense<");
  expect(known).toContain(">iSense</span>");
  expect(known).toContain("Barrierefreiheit: GRETA");
  expect(known).not.toContain("Audiodeskription");
  expect(known).toContain("Freie Platzwahl");
  expect(details([])).toContain("Saal: keine Angabe");
  expect(details([])).toContain("keine bestätigten Angaben");
});

test("movie cards preserve date and use singular showing counts", () => {
  const html = renderToStaticMarkup(
    <MovieCard
      date="2099-12-27"
      movie={{
        movieId: 1,
        name: "Dune",
        coverUrl: null,
        cinemas: [{ ...entry, showings: [showing] }],
        showingsCount: 1,
      }}
    />,
  );
  expect(html).toContain("1 Vorstellung");
  expect(html).not.toContain("1 Vorstellungen");
  expect(html).toContain('href="/movie/1?date=2099-12-27&amp;city=berlin"');
  expect(html).toContain('href="/cinema/mitte/42?date=2099-12-27"');
});

test("the weekly agenda assigns late bookings to the cinema's day across New Year", () => {
  const days = [
    "2099-12-27",
    "2099-12-28",
    "2099-12-29",
    "2099-12-30",
    "2099-12-31",
    "2100-01-01",
    "2100-01-02",
  ];
  const html = renderToStaticMarkup(
    <MovieWeek
      movieName="Dune"
      days={days}
      entries={[
        {
          cinema: entry.cinema,
          showings: [
            { ...showing, dateTime: "2099-12-31T23:15:00Z" },
            {
              ...showing,
              id: 2,
              dateTime: "2100-01-02T22:59:00Z",
              bookingUrl: null,
            },
          ],
        },
      ]}
    />,
  );
  const sections = html.split("<section").slice(1);
  expect(sections).toHaveLength(7);
  expect(sections[4]).toContain("Keine Vorstellungen gelistet");
  expect(sections[5]).toContain('href="https://tickets.example/1"');
  expect(sections[5]).toContain("00:15");
  expect(sections[6]).toContain("23:59");
  expect(sections[6]).not.toContain("tickets.example");
});

test("city counts distinguish directory cinemas from those with programme and resolve metadata by ID", () => {
  const movie = {
    movieId: 7,
    name: "Dune",
    coverUrl: null,
    showings: [
      {
        id: 1,
        dateTime: new Date("2099-12-27T19:00:00Z"),
        bookingUrl: "https://tickets.example/1",
        rawMovieName: "Dune",
        showingAdditionalData: [],
        timeZone: "Europe/Berlin",
      },
    ],
  };
  const html = renderToStaticMarkup(
    <NuqsTestingAdapter>
      <MoviesByCinemaList
        date="2099-12-27"
        city={{
          name: "Berlin",
          slug: "berlin",
          movieMetadata: { 7: { overview: "Metadaten zur Film-ID sieben" } },
          cinemas: [
            { id: 1, name: "Kino Eins", slug: "eins", movies: [movie] },
            { id: 2, name: "Kino Zwei", slug: "zwei", movies: [movie] },
            { id: 3, name: "Kino Leer", slug: "leer", movies: [] },
          ],
        }}
      />
    </NuqsTestingAdapter>,
  );
  expect(html).toContain("3 Kinos im Verzeichnis, 2 mit Programm");
  expect(html).toContain("1 Film");
  expect(html).not.toContain("1 Filme");
  expect(html).toContain("2 Vorstellungen");
  expect(html).toContain("Metadaten zur Film-ID sieben");
});

test("filter selection is exposed and sorting is a labelled select", () => {
  const Filters = () => (
    <ShowingFilterBar
      programme={{
        ...useProgramme([]),
        filters: { selectedTags: ["OV"], timeWindow: "all" },
        sortBy: "name",
      }}
    />
  );
  const html = renderToStaticMarkup(
    <NuqsTestingAdapter>
      <Filters />
    </NuqsTestingAdapter>,
  );
  expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>OV</);
  expect(html).toContain('aria-label="Filme sortieren"');
  expect(html).toContain('<option value="name" selected="">');
});

test("cinema selection distinguishes equal slugs and retains only the selected hidden ID", () => {
  const html = renderToStaticMarkup(
    <CinemaFilterBar
      options={Array.from({ length: 7 }, (_, index) => ({
        id: index + 1,
        slug: "same-slug",
        name: `Kino ${index + 1}`,
      }))}
      selectedIds={[6]}
      onToggle={() => {}}
      onClear={() => {}}
    />,
  );
  const selected = html.match(
    /<button[^>]*aria-pressed="true"[^>]*>(.*?)<\/button>/g,
  );
  expect(selected).toHaveLength(1);
  expect(selected?.[0]).toContain("Kino 6");
  expect(html).not.toContain("Kino 7");
  expect(html).toContain("Kinoauswahl zurücksetzen");
});

test("input errors use their FormField context and link label, input and message", () => {
  const ErrorForm = () => {
    const form = useForm({
      defaultValues: { cinemaName: "" },
      errors: {
        cinemaName: { type: "required", message: "Bitte gib ein Kino ein." },
      },
    });
    return (
      <Form {...form}>
        <InputFormField
          name="cinemaName"
          control={form.control}
          label="Kino"
          required
        />
      </Form>
    );
  };
  const html = renderToStaticMarkup(<ErrorForm />);
  const inputId = html.match(/<input[^>]+\sid="([^"]+)"/)?.[1];
  expect(inputId).toBeDefined();
  expect(html).toContain(`for="${inputId}"`);
  expect(html).toContain('aria-invalid="true"');
  expect(html).toContain(
    `id="${inputId?.replace(/-form-item$/, "-form-item-message")}"`,
  );
  expect(html).toContain("Bitte gib ein Kino ein.");
});

test("the timeline orders every screening by start across films and groups by cinema-local hour", () => {
  const at = (id: number, dateTime: string) => ({
    ...showing,
    id,
    dateTime,
    bookingUrl: `https://tickets.example/${id}`,
  });
  const other = { ...entry.cinema, id: 43, slug: "rastatt", name: "Forum" };
  const html = renderToStaticMarkup(
    <ScreeningTimeline
      date="2099-12-27"
      movies={[
        {
          movieId: 1,
          name: "Zebra",
          coverUrl: null,
          showingsCount: 3,
          cinemas: [
            {
              cinema: entry.cinema,
              showings: [
                at(1, "2099-12-27T18:59:00Z"),
                at(4, "2099-12-27T21:00:00Z"),
              ],
            },
            { cinema: other, showings: [at(3, "2099-12-27T19:30:00Z")] },
          ],
        },
        {
          movieId: 2,
          name: "Alpha",
          coverUrl: null,
          showingsCount: 1,
          cinemas: [
            { cinema: other, showings: [at(2, "2099-12-27T19:00:00Z")] },
          ],
        },
      ]}
    />,
  );
  expect(
    [...html.matchAll(/tickets\.example\/(\d)|<h3[^>]*>([^<]+)/g)].map(
      (match) => match[1] ?? match[2],
    ),
  ).toEqual(["19 Uhr", "1", "20 Uhr", "2", "3", "22 Uhr", "4"]);
  expect(html).toContain('href="/cinema/rastatt/43?date=2099-12-27"');
});

test.each([
  { distances: [null, null], first: 2, other: 1 },
  { distances: [3, 12], first: 1, other: 2 },
])(
  "a collapsed film card shows the nearest, else the next cinema: %j",
  ({ distances, first, other }) => {
    const html = renderToStaticMarkup(
      <MovieCard
        movie={{
          movieId: 1,
          name: "Dune",
          coverUrl: null,
          showingsCount: 2,
          cinemas: [
            { hour: 21, id: 1 },
            { hour: 18, id: 2 },
          ].map(({ hour, id }, index) => {
            const next = {
              ...showing,
              id,
              dateTime: `2099-12-27T${hour}:00:00Z`,
              bookingUrl: `https://tickets.example/${id}`,
            };
            return {
              cinema: { ...entry.cinema, id, distanceKm: distances[index] },
              showings: [next],
              nextShowing: next,
            };
          }),
        }}
      />,
    );
    const [visible, hidden] = html.split(' hidden=""');
    expect(visible).toContain(`https://tickets.example/${first}`);
    expect(visible).not.toContain(`https://tickets.example/${other}`);
    expect(visible).toContain("1 weiteres Kino");
    expect(hidden).toContain(`https://tickets.example/${other}`);
  },
);
