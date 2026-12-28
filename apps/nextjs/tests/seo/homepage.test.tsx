import type { ComponentProps } from "react";
import {
  afterEach,
  beforeEach,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { HomepageShowing } from "@waslaeuftin/helpers/homepageProgramme";

const query = mock((..._args: unknown[]) =>
  Promise.resolve<(HomepageShowing & { rawMovieName?: string })[]>([]),
);
let english = false;
await mock.module("@waslaeuftin/lib/language-server", () => ({
  getEnglish: async () => english,
}));
await mock.module("@waslaeuftin/db/client", () => ({
  db: { $queryRaw: query },
}));
await mock.module("next/link", () => ({
  default: (props: ComponentProps<"a">) => <a {...props} />,
}));
await mock.module("@waslaeuftin/components/SiteWrapper", () => ({
  SiteWrapper: ({ children }: ComponentProps<"div">) => <div>{children}</div>,
}));
await mock.module("@waslaeuftin/components/NearbyCinemasSection", () => ({
  NearbyCinemasSection: () => <i>nearby</i>,
}));
await mock.module("@waslaeuftin/components/CommandSearch", () => ({
  CommandSearch: () => <i>search</i>,
}));
const { homepageProgramme, selectHomepageShowings } =
  await import("@waslaeuftin/helpers/homepageProgramme");
const { default: Home } = await import("@waslaeuftin/app/page");

const showing = (
  id: number,
  dateTime: string,
  overrides: Partial<HomepageShowing> = {},
): HomepageShowing => ({
  id,
  dateTime: new Date(dateTime),
  cityName: "Köln",
  citySlug: "köln",
  cinemaId: 7,
  cinemaName: "Odeon Kino",
  cinemaSlug: "odeon_kino",
  country: "GERMANY",
  movieId: id,
  movieName: `Film ${id}`,
  releaseDate: null,
  ...overrides,
});
const render = async (searchParams: { date?: string; searchQuery?: string }) =>
  renderToStaticMarkup(
    await Home({ searchParams: Promise.resolve(searchParams) }),
  );

// The programme cache outlives a test, so every test runs on its own day.
let day = 0;
beforeEach(() => {
  english = false;
  day += 1;
  setSystemTime(new Date(`2026-07-0${day}T10:00:00Z`));
  query.mockReset();
  query.mockResolvedValue([]);
});
afterEach(() => setSystemTime());

test("anonymous HTML links city, cinema and movie at their canonical URLs with local time", async () => {
  query.mockResolvedValue([
    showing(3, "2026-07-01T18:15:00Z", {
      movieName: "Metropolis",
      releaseDate: "1927-01-10",
    }),
  ]);
  const html = await render({});
  expect(html).toContain('href="/city/k%C3%B6ln"');
  expect(html).toContain('href="/cinema/odeon_kino/7"');
  expect(html).toContain('href="/movie/3"');
  expect(html).toContain("Metropolis (1927)");
  expect(html).toMatch(/dateTime="2026-07-01T18:15:00.000Z"[^>]*>20:15</i);
});

test("a selected day keeps its date in every link and queries only that day", async () => {
  query.mockResolvedValue([showing(3, "2026-07-20T18:15:00Z")]);
  const html = await render({ date: "2026-07-20" });
  for (const path of ["/city/k%C3%B6ln", "/cinema/odeon_kino/7", "/movie/3"])
    expect(html).toContain(`href="${path}?date=2026-07-20"`);
  const bounds = query.mock.lastCall!.filter((value) => value instanceof Date);
  expect(bounds.map((bound) => bound.toISOString())).toEqual([
    "2026-07-02T10:00:00.000Z",
    "2026-07-19T22:00:00.000Z",
    "2026-07-20T22:00:00.000Z",
    "2026-07-19T23:00:00.000Z",
    "2026-07-20T23:00:00.000Z",
  ]);
  await homepageProgramme("2026-07-19T22:00:00Z");
  expect(query).toHaveBeenCalledTimes(1);
});

test("search and past days do not query the programme", async () => {
  const search = await render({ searchQuery: "Dune" });
  expect(search).toContain("search");
  expect(search).not.toContain("homepage-programme");
  expect(await render({ date: "2026-06-01" })).toContain(
    "keine kommenden Vorstellungen",
  );
  expect(query).not.toHaveBeenCalled();
});

test("requests share one query until a minute passes or a shown screening starts", async () => {
  query.mockResolvedValue([showing(1, "2026-07-04T10:00:30Z")]);
  await Promise.all([homepageProgramme(), homepageProgramme()]);
  setSystemTime(new Date("2026-07-04T10:00:29Z"));
  expect(await homepageProgramme()).toHaveLength(1);
  expect(query).toHaveBeenCalledTimes(1);

  query.mockResolvedValue([]);
  setSystemTime(new Date("2026-07-04T10:00:30Z"));
  expect(await homepageProgramme()).toEqual([]);
  setSystemTime(new Date("2026-07-04T10:01:29Z"));
  await homepageProgramme();
  expect(query).toHaveBeenCalledTimes(2);
  setSystemTime(new Date("2026-07-04T10:01:30Z"));
  await homepageProgramme();
  expect(query).toHaveBeenCalledTimes(3);
});

test("English listings keep a late London show on its local day", async () => {
  english = true;
  query.mockResolvedValue([
    {
      ...showing(4, "2026-07-22T22:30:00Z", {
        country: "UNITED_KINGDOM",
        cityName: "London",
        citySlug: "london",
      }),
      rawMovieName: "Local title",
    },
  ]);
  const html = await render({ date: "2026-07-22" });
  expect(html).toContain("23:30");
  expect(html).toContain("Local title");
  expect(html).toContain("/city/london?date=2026-07-22");
  expect(html).not.toContain("Vorstellungen");
});

test("a failed query is reported and not cached", async () => {
  query.mockRejectedValueOnce(new Error("database unavailable"));
  await expect(render({})).rejects.toThrow("database unavailable");
  expect(await homepageProgramme()).toEqual([]);
});

test("cities show three different films, preferring other cinemas and films new to the page", () => {
  const at = (minute: number) => `2026-07-06T18:${minute}:00Z`;
  const wien = { cityName: "Wien", citySlug: "wien" };
  const cities = selectHomepageShowings([
    showing(1, at(10), { movieId: 1, cinemaId: 1 }),
    showing(2, at(11), { movieId: 1, cinemaId: 2 }),
    showing(3, at(12), { movieId: 2, cinemaId: 1 }),
    showing(4, at(13), { movieId: 3, cinemaId: 2 }),
    showing(5, at(14), { movieId: 4, cinemaId: 3 }),
    showing(6, at(10), { ...wien, movieId: 1, cinemaId: 4 }),
    showing(7, at(11), { ...wien, movieId: 5, cinemaId: 4 }),
  ]);
  expect(
    cities.map((city) => [city.slug, city.showings.map(({ id }) => id)]),
  ).toEqual([
    ["köln", [1, 4, 5]],
    ["wien", [6, 7]],
  ]);
});
