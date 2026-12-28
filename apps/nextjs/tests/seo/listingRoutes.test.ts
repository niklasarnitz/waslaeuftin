import { beforeEach, describe, expect, mock, test } from "bun:test";

const cinema = {
  id: 7,
  name: "Größe",
  slug: "größe_a/b",
  cityId: 1,
  city: { id: 1, name: "Lüneburg", slug: "lüneburg" },
  cinemas: [],
};
let sameSlugCinemas = [cinema];
const reachedRender = new Error("page rendered without redirecting");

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
const { default: CinemaPage } =
  await import("@waslaeuftin/app/cinema/[cinemaSlug]/[cinemaId]/page");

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
  sameSlugCinemas = [cinema];
});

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
