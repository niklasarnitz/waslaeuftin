import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { useForm } from "react-hook-form";

import type { ListingCinemaEntry, ListingShowing } from "@waslaeuftin/core";
import { InputFormField } from "@waslaeuftin/components/input-form-field";
import { CinemaFilterBar } from "@waslaeuftin/components/movie-listing/CinemaFilterBar";
import { CinemaShowingsCard } from "@waslaeuftin/components/movie-listing/CinemaShowingsCard";
import { MovieCard } from "@waslaeuftin/components/movie-listing/MovieCard";
import { ShowingTimePill } from "@waslaeuftin/components/movie-listing/ShowingTimePill";
import { MoviesByCinemaList } from "@waslaeuftin/components/MoviesByCinemaList";
import { ShowingFilterBar } from "@waslaeuftin/components/ShowingFilterBar";
import { Form } from "@waslaeuftin/components/ui/form";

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
    expect(unavailable).toContain("Onlinebuchung nicht verfügbar");
  }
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
  expect(html).toContain('href="/cinema/mitte/42?date=2099-12-27"');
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
    />,
  );
  expect(html).toContain("3 Kinos im Verzeichnis, 2 mit Programm");
  expect(html).toContain("1 Film");
  expect(html).not.toContain("1 Filme");
  expect(html).toContain("2 Vorstellungen");
  expect(html).toContain("Metadaten zur Film-ID sieben");
});

test("filter selection is exposed and sorting is a labelled select", () => {
  const html = renderToStaticMarkup(
    <ShowingFilterBar
      filters={{ selectedTags: ["OV"], timeWindow: "all" }}
      onChangeFilters={() => {}}
      sortBy="name"
      onChangeSortBy={() => {}}
    />,
  );
  expect(html).toContain('aria-pressed="true"');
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
