import type { ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

let english = false;
const germanCity = {
  id: 1,
  name: "Lüneburg",
  slug: "lüneburg",
  country: "GERMANY",
};
const london = {
  id: 2,
  name: "London",
  slug: "london",
  country: "UNITED_KINGDOM",
};
let cities = [germanCity];
const findCinemas = mock((_query: unknown) =>
  Promise.resolve(
    cities.length === 1 && cities[0] === london
      ? [
          {
            country: london.country,
            showings: [{ id: 42, rawMovieName: "Members' Preview: Club Kid" }],
          },
        ]
      : [],
  ),
);
const movie = {
  name: "Original title",
  coverUrl: null,
  tmdbMovieId: 7,
  tmdbMetadata: {
    releaseDate: "2026-01-01",
    overview: "Original synopsis",
    genres: "Komödie",
    runtime: 90,
    trailerUrl: "https://example.org/trailer",
  },
  showings: [{ id: 1 }],
};

mock.module("@waslaeuftin/lib/language-server", () => ({
  getEnglish: () => Promise.resolve(english),
}));
mock.module("@waslaeuftin/db/client", () => ({
  db: {
    movie: { findUnique: () => Promise.resolve(movie) },
    city: { findMany: () => Promise.resolve(cities) },
    cinema: { findMany: findCinemas },
    $queryRaw: async () => [
      {
        id: 42,
        rawMovieName: "Club Kid",
        fallback: { overview: "London synopsis", certification: "12A" },
      },
    ],
  },
}));
mock.module("@waslaeuftin/components/SiteWrapper", () => ({
  SiteWrapper: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
mock.module("@waslaeuftin/components/movie-listing/MovieWeek", () => ({
  MovieWeek: ({ days }: { days: string[] }) => <div>{days.join(",")}</div>,
}));
mock.module("@waslaeuftin/components/WatchlistButton", () => ({
  WatchlistButton: ({ movie }: { movie: { name: string } }) => (
    <button>Watchlist: {movie.name}</button>
  ),
}));

const route = await import("@waslaeuftin/app/movie/[movieId]/page");
const props = () => ({
  params: Promise.resolve({ movieId: "7" }),
  searchParams: Promise.resolve({ date: "2099-10-07" }),
});

beforeEach(() => {
  findCinemas.mockClear();
  english = false;
  cities = [germanCity];
});
afterEach(() => setSystemTime());

test("UK metadata and watchlist use the cinema title without changing the canonical film ID", async () => {
  cities = [london];
  const metadata = await route.generateMetadata(props());
  expect(metadata.title).toContain("Members' Preview: Club Kid (2026)");
  expect(metadata.alternates?.canonical).toBe("/movie/7");
  const html = renderToStaticMarkup(await route.default(props()));
  expect(html).toContain("Watchlist: Members&#x27; Preview: Club Kid (2026)");
  expect(html).toContain("London synopsis");
  expect(html).toContain("12A");
  expect(html).toContain("90 Min.");
  expect(html).not.toContain("Komödie");
  expect(html).not.toContain("https://example.org/trailer");
});

test.each([true, false])(
  "movie metadata translates the UI while retaining identity and canonical URL (English: %s)",
  async (language) => {
    english = language;
    const metadata = await route.generateMetadata(props());
    expect(metadata.title).toContain(
      language ? "Showtimes & tickets" : "Spielzeiten & Tickets",
    );
    expect(metadata.title).toContain("Original title (2026)");
    expect(metadata.description).toContain(
      language
        ? "Where is Original title (2026) showing?"
        : "Wo läuft Original title (2026)?",
    );
    expect(metadata.alternates?.canonical).toBe("/movie/7");
    expect(metadata.robots).toEqual({ index: false, follow: true });
  },
);

test.each([true, false])(
  "movie page translates labels but not catalogue metadata or city links (English: %s)",
  async (language) => {
    english = language;
    const html = renderToStaticMarkup(await route.default(props()));
    expect(html).toContain(language ? "Film information" : "Filminformationen");
    expect(html).toContain(language ? "Watch trailer" : "Trailer ansehen");
    expect(html).toContain(language ? "Compare 7 days" : "7 Tage im Vergleich");
    expect(html).toContain(language ? "90 min" : "90 Min.");
    expect(html).toContain("Original synopsis");
    expect(html).toContain("Komödie");
    expect(html).toContain(
      'href="/city/l%C3%BCneburg?date=2099-10-07&amp;movieId=7"',
    );
  },
);

test.each([true, false])(
  "movie empty state follows UI language (English: %s)",
  async (language) => {
    english = language;
    cities = [];
    const html = renderToStaticMarkup(await route.default(props()));
    expect(html).toContain(
      language
        ? "No showings listed for this week. Choose another date."
        : "Für diese Woche sind keine Vorstellungen gelistet. Wähle ein anderes Datum.",
    );
  },
);

test("movie comparison queries bound each week by venue-local midnight", async () => {
  await route.default({
    ...props(),
    searchParams: Promise.resolve({ date: "2099-10-06T22:00:00Z" }),
  });
  expect(findCinemas).toHaveBeenCalledWith(
    expect.objectContaining({
      select: expect.objectContaining({
        country: true,
        showings: expect.objectContaining({
          where: expect.objectContaining({
            OR: [
              {
                cinema: {
                  country: {
                    notIn: ["UNITED_KINGDOM", "IRELAND", "ITALY", "DENMARK"],
                  },
                },
                dateTime: {
                  gt: expect.any(Date),
                  gte: new Date("2099-10-06T22:00:00Z"),
                  lt: new Date("2099-10-13T22:00:00Z"),
                },
              },
              ...["UNITED_KINGDOM", "IRELAND"].map((country) => ({
                cinema: { country },
                dateTime: {
                  gt: expect.any(Date),
                  gte: new Date("2099-10-06T23:00:00Z"),
                  lt: new Date("2099-10-13T23:00:00Z"),
                },
              })),
              ...["ITALY", "DENMARK"].map((country) => ({
                cinema: { country },
                dateTime: {
                  gt: expect.any(Date),
                  gte: new Date("2099-10-06T22:00:00Z"),
                  lt: new Date("2099-10-13T22:00:00Z"),
                },
              })),
            ],
          }),
        }),
      }),
    }),
  );
});

test.each([
  london,
  { id: 3, name: "Dublin", slug: "dublin", country: "IRELAND" },
])(
  "$name keeps tonight's column after Berlin midnight, even in a mixed comparison",
  async (city) => {
    setSystemTime(new Date("2027-07-01T22:15Z"));
    cities = [germanCity, city];
    const render = async (slugs: string[]) =>
      renderToStaticMarkup(
        await route.default({
          params: props().params,
          searchParams: Promise.resolve({ city: slugs }),
        }),
      );
    const week =
      "2027-07-01,2027-07-02,2027-07-03,2027-07-04,2027-07-05,2027-07-06,2027-07-07";
    expect(await render([city.slug])).toContain(`>${week}<`);
    expect(await render([city.slug, germanCity.slug])).toContain(
      `>${week},2027-07-08<`,
    );
  },
);

test.each([true, false])(
  "movie city selector follows UI language (English: %s)",
  async (language) => {
    english = language;
    cities.push(london);
    const html = renderToStaticMarkup(await route.default(props()));
    expect(html).toContain(language ? "Choose a city" : "Stadt wählen");
    expect(html).toContain(language ? ">Show<" : ">Anzeigen<");
  },
);
