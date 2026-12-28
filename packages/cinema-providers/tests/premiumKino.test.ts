import { expect, spyOn, test } from "bun:test";

import { getPremiumKinoMovies } from "@waslaeuftin/cinema-providers/server";

test("PremiumKino retains role-filtered credits, plain fallbacks and explicit booking data without extra calls", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      movies: [
        {
          id: "film",
          name: "Film",
          year: 1968,
          dateStart: "1968-09-11T00:00:00.000",
          minutes: 148,
          rating: 12,
          casts: [
            { function: "cast13Director", name: " Stanley Kubrick " },
            { function: "cast12Script", name: "Not a director" },
            { function: "cast31Actor", name: " Keir Dullea " },
            { function: "cast31Actor", name: "Keir Dullea" },
          ],
          translations: [
            {
              language: "Deutsch",
              name: "Film",
              descLong: "<p>Eine <b>Geschichte</b>.</p>",
            },
            { language: "Englisch", name: "Not necessarily original" },
          ],
          genreIds: ["scifi"],
          poster: { src: "https://images.example/poster.jpg" },
          trailers: [
            {
              url1080: "http://unsafe.example/trailer.mp4",
              url720: "https://video.example/trailer.mp4",
            },
          ],
        },
      ],
      performances: [
        {
          id: "session",
          movieId: "film",
          begin: "2027-07-01T19:00:00.000",
          end: "2027-07-01T21:45:00.000",
          slug: "film",
          rating: 12,
          language: "Sprache: Deutsch",
          filterIds: ["atmos"],
          bookable: false,
          reservable: true,
          isAssignedSeating: true,
          workload: 100,
        },
      ],
      movieFilterGroups: [
        {
          label: "filterGenreGroup",
          affects: "movie",
          items: [{ value: "scifi", label: "Science Fiction" }],
        },
        {
          label: "filterVersionGroup",
          affects: "performance",
          items: [{ value: "atmos", label: "Dolby Atmos" }],
        },
      ],
    }),
  );
  try {
    const catalog = await getPremiumKinoMovies(42, "zoopalast");
    expect(request).toHaveBeenCalledTimes(1);
    expect(catalog.movies[0]?.evidence).toEqual({
      productionYear: 1968,
      catalogReleaseDate: "1968-09-11",
      runtimeMinutes: 148,
      director: "Stanley Kubrick",
      cast: ["Keir Dullea"],
    });
    expect(catalog.movies[0]?.sourceMetadata?.fallback).toEqual({
      overview: "Eine Geschichte.",
      posterUrl: "https://images.example/poster.jpg",
      trailerUrl: "https://video.example/trailer.mp4",
      genres: "Science Fiction",
      certification: "FSK 12",
    });
    expect(catalog.showings[0]?.sourceMetadata?.booking).toEqual({
      bookable: false,
      reservable: true,
      endsAt: "2027-07-01T21:45:00+02:00",
    });
    expect(catalog.showings[0]?.dateTime.toISOString()).toBe(
      "2027-07-01T17:00:00.000Z",
    );
    expect(catalog.showings[0]?.showingAdditionalData).toContain("Dolby Atmos");
    expect(catalog.showings[0]?.showingAdditionalData).toContain(
      "Nummerierte Plätze",
    );
  } finally {
    request.mockRestore();
  }
});

test("PremiumKino omits unknown availability, relative media and missing end times", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      movies: [
        {
          id: "film",
          name: "Film",
          poster: { src: "/movie/unknown-transformer" },
          trailers: [{ url1080: "javascript:alert(1)" }],
        },
      ],
      performances: [
        {
          id: "session",
          movieId: "film",
          begin: "2027-01-01T19:00:00",
          slug: "film",
          workload: 100,
          seatCountLow: true,
        },
      ],
    }),
  );
  try {
    const catalog = await getPremiumKinoMovies(42, "zoopalast");
    expect(catalog.movies[0]?.sourceMetadata?.fallback).toMatchObject({
      posterUrl: undefined,
      trailerUrl: undefined,
    });
    expect(catalog.showings[0]?.sourceMetadata?.booking).toEqual({});
  } finally {
    request.mockRestore();
  }
});

test.skipIf(process.env.RUN_LIVE_PROVIDER_TESTS !== "1")(
  "premiumkino: Zoopalast Berlin",
  async () => {
    const { movies, showings } = await getPremiumKinoMovies(-1, "zoopalast");

    console.info(
      `Got ${movies.length} movies with ${showings.length} showings for Zoopalast Berlin`,
    );

    expect(movies.length).toBeGreaterThan(0);
    expect(showings.length).toBeGreaterThan(0);
  },
  { timeout: 20000 },
);
