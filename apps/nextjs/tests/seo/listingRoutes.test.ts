import { beforeEach, describe, expect, mock, test } from "bun:test";

const cinema = {
  id: 7,
  name: "Größe",
  slug: "größe_a/b",
  country: "GERMANY",
  cityId: 1,
  city: { id: 1, name: "Lüneburg", slug: "lüneburg", country: "GERMANY" },
  cinemas: [],
};
let english = false;
let sameSlugCinemas = [cinema];
const reachedRender = new Error("page rendered without redirecting");

mock.module("@waslaeuftin/lib/language-server", () => ({
  getEnglish: () => Promise.resolve(english),
}));

mock.module("@waslaeuftin/db/client", () => ({
  db: {
    cinema: {
      findMany: ({ where }: { where: { slug: string } }) =>
        Promise.resolve(where.slug === cinema.slug ? sameSlugCinemas : []),
    },
  },
}));
mock.module("@waslaeuftin/helpers/programmeData", () => ({
  cityProgramme: (slug: string) =>
    Promise.resolve(
      slug === cinema.city.slug ? { ...cinema.city, cinemas: [] } : null,
    ),
  cinemaProgramme: (id: number) =>
    Promise.resolve(id === cinema.id ? cinema : null),
  cityHighlights: () => Promise.reject(reachedRender),
  cinemaAlternatives: () => Promise.reject(reachedRender),
}));
mock.module("@waslaeuftin/helpers/nextShowing", () => ({
  nextCityShowing: () => Promise.resolve({ dateTime: new Date() }),
  nextCinemaShowing: () => Promise.resolve({ dateTime: new Date() }),
}));

const city = await import("@waslaeuftin/app/city/[citySlug]/page");
const { default: LegacyCinema } =
  await import("@waslaeuftin/app/cinema/[cinemaSlug]/page");
const cinemaRoute =
  await import("@waslaeuftin/app/cinema/[cinemaSlug]/[cinemaId]/page");
const CinemaPage = cinemaRoute.default;

// Next.js signals redirects by throwing an error whose digest holds the target.
const digest = (page: Promise<unknown>) =>
  page.then(
    () => undefined,
    (error: { digest?: string }) => error.digest,
  );
const query = (date?: string) => Promise.resolve({ date });
// As in production, params carry the still percent-encoded path segment.
const encodedSlug = encodeURIComponent(cinema.slug);
const canonical = `/cinema/${encodedSlug}/7`;

beforeEach(() => {
  english = false;
  cinema.country = "GERMANY";
  cinema.city.country = "GERMANY";
  sameSlugCinemas = [cinema];
});

test.each([true, false])(
  "listing metadata uses the UI language (English: %s), not country",
  async (language) => {
    english = language;
    for (const country of ["GERMANY", "AUSTRIA", "UNITED_KINGDOM"]) {
      cinema.country = country;
      cinema.city.country = country;
      const cityMetadata = await city.generateMetadata({
        params: Promise.resolve({ citySlug: cinema.city.slug }),
        searchParams: query("2099-01-02"),
      });
      const cinemaMetadata = await cinemaRoute.generateMetadata({
        params: Promise.resolve({ cinemaSlug: encodedSlug, cinemaId: "7" }),
        searchParams: query("2099-01-02"),
      });
      for (const metadata of [cityMetadata, cinemaMetadata]) {
        expect(metadata.title).toContain(
          language ? "Cinema programme" : "Kinoprogramm",
        );
        expect(metadata.description).toContain(
          language ? "showtimes" : "Spielzeiten",
        );
        expect(metadata.robots).toEqual({ index: false, follow: true });
      }
      expect(cityMetadata.alternates?.canonical).toBe("/city/l%C3%BCneburg");
      expect(cinemaMetadata.alternates?.canonical).toBe(canonical);
    }
  },
);

test.each([true, false])(
  "missing listing metadata is localized (English: %s)",
  async (language) => {
    english = language;
    const missing = [
      await city.generateMetadata({
        params: Promise.resolve({ citySlug: "missing" }),
        searchParams: query(),
      }),
      await cinemaRoute.generateMetadata({
        params: Promise.resolve({ cinemaSlug: "missing", cinemaId: "8" }),
        searchParams: query(),
      }),
    ];
    for (const metadata of missing) {
      expect(metadata.title).toContain(language ? "Error 404" : "Fehler 404");
      expect(metadata.description).toBe(
        language
          ? "This page could not be found."
          : "Diese Seite konnte nicht gefunden werden.",
      );
      expect(metadata.robots).toEqual({ index: false, follow: true });
    }
  },
);

describe("listing routes with percent-encoded slugs", () => {
  test("city pages resolve slugs with umlauts", async () => {
    const props = {
      params: Promise.resolve({ citySlug: "l%C3%BCneburg" }),
      searchParams: query(),
    };
    const metadata = await city.generateMetadata(props);
    expect(metadata.alternates?.canonical).toBe("/city/l%C3%BCneburg");
    expect(metadata.robots).toEqual({ index: true, follow: true });
    await expect(city.default(props)).rejects.toBe(reachedRender);
  });

  test("a canonical cinema URL does not redirect to itself", async () => {
    await expect(
      CinemaPage({
        params: Promise.resolve({ cinemaSlug: encodedSlug, cinemaId: "7" }),
        searchParams: query(),
      }),
    ).rejects.toBe(reachedRender);
  });

  test("a stale cinema slug redirects permanently and keeps the date", async () => {
    expect(
      await digest(
        CinemaPage({
          params: Promise.resolve({ cinemaSlug: "alt", cinemaId: "7" }),
          searchParams: query("2099-01-02"),
        }),
      ),
    ).toBe(`NEXT_REDIRECT;replace;${canonical}?date=2099-01-02;308;`);
  });

  test("an unambiguous legacy cinema URL redirects permanently", async () => {
    expect(
      await digest(
        LegacyCinema({
          params: Promise.resolve({ cinemaSlug: encodedSlug }),
          searchParams: query("2099-01-02"),
        }),
      ),
    ).toBe(`NEXT_REDIRECT;replace;${canonical}?date=2099-01-02;308;`);
  });

  test("an ambiguous legacy cinema URL still offers a choice", async () => {
    sameSlugCinemas = [cinema, { ...cinema, id: 8 }];
    expect(
      await digest(
        LegacyCinema({
          params: Promise.resolve({ cinemaSlug: encodedSlug }),
          searchParams: query(),
        }),
      ),
    ).toBeUndefined();
  });
});
