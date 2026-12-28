import { expect, mock, test } from "bun:test";

import type { db as prismaDb } from "@waslaeuftin/db/client";

const cities = [
  { id: 1, name: "Aachen", slug: "aachen", latitude: 50.78, longitude: 6.08 },
  { id: 2, name: "Berlin", slug: "berlin", latitude: 52.52, longitude: 13.4 },
  {
    id: 3,
    name: "Unbekannt",
    slug: "unknown",
    latitude: null,
    longitude: null,
  },
];
const cinemas = [
  {
    id: 1,
    name: "A Kino",
    slug: "a",
    latitude: null,
    longitude: null,
    city: cities[0],
  },
  {
    id: 2,
    name: "B Kino",
    slug: "b",
    latitude: null,
    longitude: null,
    city: cities[1],
  },
  {
    id: 3,
    name: "C Kino",
    slug: "c",
    latitude: 52.521,
    longitude: 13.401,
    city: cities[0],
  },
  {
    id: 4,
    name: "D Kino",
    slug: "d",
    latitude: null,
    longitude: null,
    city: cities[2],
  },
];

// Pass each caller its own database; Bun module mocks are shared across files.
const db = {
  city: { findMany: () => Promise.resolve([...cities]) },
  cinema: { findMany: () => Promise.resolve([...cinemas]) },
} as unknown as typeof prismaDb;
// Router context imports must not initialize a real connection or require env.
await mock.module("@waslaeuftin/db/client", () => ({ db: {} }));
await mock.module("@waslaeuftin/api/internal/umami", () => ({
  getAnalyticsPlatform: () => undefined,
  getAnalyticsSource: () => "web",
  trackCinemaView: () => Promise.resolve(undefined),
  trackCityView: () => Promise.resolve(undefined),
  trackMobileEvent: () => Promise.resolve(undefined),
}));
const { citiesRouter } =
  await import("@waslaeuftin/api/internal/router/cities");
const caller = citiesRouter.createCaller({ db, headers: new Headers() });

test("empty search returns the nearest cities and cinemas, including city coordinate fallback", async () => {
  const result = await caller.search({
    query: "",
    location: { latitude: 52.52, longitude: 13.4 },
  });
  expect(result.cities.map((city) => city.id)).toEqual([2, 1]);
  expect(result.cinemas.map((cinema) => cinema.id)).toEqual([2, 3, 1]);
  expect(result.movies).toEqual([]);
});

test("legacy searches without location remain alphabetical", async () => {
  const result = await caller.search("");
  expect(result.cities.map((city) => city.id)).toEqual([1, 2, 3]);
  expect(result.cinemas.map((cinema) => cinema.id)).toEqual([1, 2, 3, 4]);
});

test("an exact or leading city name is not cut off by earlier partial matches", async () => {
  const names = ["A-Hof", "B-Hof", "C-Hof", "D-Hof", "E-Hof", "Hof", "Hofheim"];
  const rows = names.map((name, id) => ({ ...cities[0], id, name }));
  const matches = {
    city: {
      findMany: ({ take }: { take?: number }) =>
        Promise.resolve(rows.slice(0, take)),
    },
    cinema: { findMany: () => Promise.resolve([]) },
  } as unknown as typeof prismaDb;
  const result = await citiesRouter
    .createCaller({ db: matches, headers: new Headers() })
    .search({ query: "hof", includeMovies: false });
  expect(result.cities.map((city) => city.name)).toEqual([
    "Hof",
    "Hofheim",
    "A-Hof",
    "B-Hof",
    "C-Hof",
  ]);
});
