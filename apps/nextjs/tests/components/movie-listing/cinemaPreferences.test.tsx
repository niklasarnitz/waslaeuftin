import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { Star } from "lucide-react";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { renderToStaticMarkup } from "react-dom/server";

import type { Programme } from "@waslaeuftin/hooks/useProgramme";
import * as cinemaPreferences from "@waslaeuftin/hooks/useCinemaPreferences";

const {
  EXCLUSIONS_KEY,
  PINS_KEY,
  readCinemaChoices,
  toggleExclusion,
  togglePin,
} = cinemaPreferences;

// Server rendering never reads the browser's storage, so hand the stored
// choices to the components as they are after hydration.
await mock.module("@waslaeuftin/hooks/useCinemaPreferences", () => ({
  ...cinemaPreferences,
  useCinemaPreferences: () => {
    const { pins, exclusions } = readCinemaChoices();
    return {
      preferences: { language: "any", pinnedIds: pins.map(({ id }) => id) },
      pins,
      exclusions,
      setLanguage: () => {},
      togglePin,
      toggleExclusion,
    };
  },
}));
const { useProgramme } = await import("@waslaeuftin/hooks/useProgramme");
const { CinemaMovies } = await import("@waslaeuftin/components/CinemaMovies");
const { CinemaChoices, ShowingFilterBar } =
  await import("@waslaeuftin/components/ShowingFilterBar");

const values = new Map<string, string>();
let storageFull = false;
const originalStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  "localStorage",
);
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storageFull) throw new Error("QuotaExceededError");
      values.set(key, value);
    },
  },
});
afterAll(() => {
  if (originalStorage)
    Object.defineProperty(globalThis, "localStorage", originalStorage);
  else Reflect.deleteProperty(globalThis, "localStorage");
});
beforeEach(() => {
  storageFull = false;
  values.clear();
});

const eins = { id: 1, name: "Kino Eins" };
const zwei = { id: 2, name: "Kino Zwei" };
const cinemas = [eins, zwei].map((cinema) => ({
  ...cinema,
  slug: `kino-${cinema.id}`,
  movies: [
    {
      movieId: cinema.id,
      name: `Film ${cinema.id}`,
      coverUrl: null,
      tmdbMetadata: null,
      showings: [
        {
          id: cinema.id,
          dateTime: new Date("2099-12-27T19:00:00Z"),
          timeZone: "Europe/Berlin",
          bookingUrl: null,
          rawMovieName: `Film ${cinema.id}`,
          showingAdditionalData: [],
        },
      ],
    },
  ],
}));

const renderBar = () => {
  let programme!: Programme;
  const Listing = () => {
    programme = useProgramme(cinemas) as Programme;
    return <ShowingFilterBar programme={programme} />;
  };
  const html = renderToStaticMarkup(
    <NuqsTestingAdapter>
      <Listing />
    </NuqsTestingAdapter>,
  );
  return { html, programme };
};

test("a cinema is either pinned or excluded, and both survive a reload", () => {
  togglePin(eins);
  togglePin(zwei);
  // Listing cinemas carry more fields; only the ID and name are stored.
  toggleExclusion(cinemas[0]!);
  expect(readCinemaChoices()).toEqual({ pins: [zwei], exclusions: [eins] });
  expect(JSON.parse(values.get(PINS_KEY)!)).toEqual([zwei]);
  expect(JSON.parse(values.get(EXCLUSIONS_KEY)!)).toEqual([eins]);

  togglePin(eins);
  expect(readCinemaChoices()).toEqual({ pins: [zwei, eins], exclusions: [] });
  toggleExclusion(zwei);
  toggleExclusion(zwei);
  expect(readCinemaChoices()).toEqual({ pins: [eins], exclusions: [] });
});

test("damaged or conflicting storage is repaired and refused storage lasts for the visit", () => {
  values.set(PINS_KEY, JSON.stringify([eins, zwei, { id: "3" }]));
  values.set(EXCLUSIONS_KEY, "{");
  expect(readCinemaChoices()).toEqual({ pins: [eins, zwei], exclusions: [] });
  values.set(EXCLUSIONS_KEY, JSON.stringify([eins, null]));
  expect(readCinemaChoices()).toEqual({ pins: [zwei], exclusions: [eins] });

  storageFull = true;
  toggleExclusion(zwei);
  expect(readCinemaChoices()).toEqual({ pins: [], exclusions: [eins, zwei] });
  storageFull = false;
  toggleExclusion(zwei);
  expect(JSON.parse(values.get(EXCLUSIONS_KEY)!)).toEqual([eins]);
});

test("excluded cinemas leave the programme but stay restorable, also after a filter reset", () => {
  toggleExclusion(eins);
  const { html, programme } = renderBar();
  expect(programme.movies.map((movie) => movie.name)).toEqual(["Film 2"]);
  expect(programme.cinemas).toHaveLength(2);
  expect(programme.hasFilters).toBe(false);
  expect(html).toContain("1 Kino ausgeblendet.");

  programme.reset();
  expect(readCinemaChoices().exclusions).toEqual([eins]);

  toggleExclusion(zwei);
  const allHidden = renderBar();
  expect(allHidden.programme.movies).toEqual([]);
  expect(allHidden.html).toContain(
    "Alle Kinos dieser Auswahl sind ausgeblendet.",
  );
  expect(allHidden.html).toContain("Ausgeblendete Kinos verwalten");
});

test("chosen cinemas are listed even outside the area and past the first five", () => {
  const listed = Array.from({ length: 7 }, (_, index) => ({
    id: index + 1,
    name: `Kino ${index + 1}`,
  }));
  const render = (available: typeof listed) =>
    renderToStaticMarkup(
      <CinemaChoices
        legend="Kinos ausblenden"
        icon={Star}
        cinemas={available}
        chosen={[
          { id: 7, name: "Kino 7" },
          { id: 99, name: "Kino Fern" },
        ]}
        onToggle={() => {}}
      />,
    ).match(/<button[^>]*aria-pressed="true".*?<\/button>/g);
  for (const available of [listed, []]) {
    const pressed = render(available);
    expect(pressed).toHaveLength(2);
    expect(pressed?.[0]).toContain("Kino 7");
    expect(pressed?.[1]).toContain("Kino Fern");
  }
});

test("the page of an excluded cinema keeps its programme and offers to restore it", () => {
  const render = () =>
    renderToStaticMarkup(
      <NuqsTestingAdapter>
        <CinemaMovies
          cinema={{ ...cinemas[0]!, city: { slug: "berlin", name: "Berlin" } }}
          date="2099-12-27"
        />
      </NuqsTestingAdapter>,
    );
  expect(render()).not.toContain("Wieder einblenden");
  toggleExclusion(eins);
  const html = render();
  expect(html).toContain("Film 1");
  expect(html).toContain("1 Vorstellung ");
  expect(html).toContain("Wieder einblenden");
});

test("alternatives count venues for the same film, separately from the selected cinema", () => {
  const city = { slug: "berlin", name: "Berlin" };
  const cinema = { ...cinemas[0]!, city };
  const slot = cinema.movies[0]!.showings[0]!;
  const render = () =>
    renderToStaticMarkup(
      <NuqsTestingAdapter>
        <CinemaMovies
          cinema={cinema}
          nearby={[
            {
              ...zwei,
              slug: "zwei",
              city,
              distanceKm: 1.2,
              showings: [
                { ...slot, id: 11, movieId: 1 },
                { ...slot, id: 12, movieId: 1 },
              ],
            },
            {
              id: 3,
              name: "Drei",
              slug: "drei",
              city,
              distanceKm: 2,
              showings: [{ ...slot, id: 13, movieId: 2 }],
            },
          ]}
        />
      </NuqsTestingAdapter>,
    );
  expect(render()).toContain("1 anderes Kino in der Nähe");
  expect(render()).toContain("1 Film · 1 Vorstellung");
  toggleExclusion(zwei);
  expect(render()).not.toContain("in der Nähe");
});
