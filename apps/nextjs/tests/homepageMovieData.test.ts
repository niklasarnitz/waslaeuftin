import { expect, test } from "bun:test";

import { buildHomepageMovieData } from "@waslaeuftin/app/api/homepage/movieData";

test("REST totals count the complete future catalogue, independently of its 18-card preview", () => {
  const movies = Array.from({ length: 25 }, (_, index) => ({
    movieId: index + 1,
    name: index < 2 ? "Dune" : `Film ${String(index).padStart(2, "0")}`,
    coverUrl: null,
    tmdbMetadata: null,
    showings: [
      {
        id: index + 1,
        movieId: index + 1,
        cinemaId: 1,
        dateTime: new Date("2099-06-15T18:00:00Z"),
        rawMovieName: "Dune (OV)",
        showingAdditionalData: ["IMAX 3D"],
        bookingUrl: null,
        timeZone: "Europe/Berlin",
      },
    ],
  }));
  const cinemas = [
    {
      id: 1,
      name: "A",
      slug: "a",
      distanceKm: 1,
      city: { name: "Berlin", slug: "berlin" },
      movies: [
        ...movies,
        {
          movieId: 100,
          name: "Already started",
          coverUrl: null,
          tmdbMetadata: null,
          showings: [
            {
              id: 100,
              dateTime: new Date("2000-01-01T18:00:00Z"),
              rawMovieName: "Already started",
            },
          ],
        },
      ],
    },
    {
      id: 2,
      name: "B",
      slug: "b",
      distanceKm: 2,
      city: { name: "Berlin", slug: "berlin" },
      movies: [
        {
          ...movies[0],
          showings: [{ ...movies[0]?.showings[0], id: 200, cinemaId: 2 }],
        },
      ],
    },
  ] as unknown as Parameters<typeof buildHomepageMovieData>[0];
  const result = buildHomepageMovieData(cinemas);
  expect(result.movieCount).toBe(25);
  expect(result.totalShowings).toBe(26);
  expect(result.visibleMovieCount).toBe(18);
  expect(result.visibleShowingsCount).toBe(19);
  expect(result.movies).toHaveLength(18);
  const dune = result.movies.filter((movie) => movie.name === "Dune");
  expect(dune.map((movie) => movie.movieId)).toEqual([1, 2]);
  expect(dune[0]?.cinemas).toHaveLength(2);
  expect(dune[0]?.showingsCount).toBe(2);
  expect(dune[0]?.nextShowing).toMatchObject({
    id: 1,
    movieId: 1,
    cinemaId: 1,
    timeZone: "Europe/Berlin",
    tags: ["OV"],
  });
  expect(result.movies.some((movie) => movie.movieId === 100)).toBe(false);
});

test("REST empty results have consistent zero totals", () => {
  expect(buildHomepageMovieData([])).toEqual({
    movies: [],
    movieCount: 0,
    visibleMovieCount: 0,
    totalShowings: 0,
    visibleShowingsCount: 0,
  });
});
