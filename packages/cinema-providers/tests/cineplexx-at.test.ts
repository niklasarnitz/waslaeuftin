import { expect, test } from "bun:test";

import type { CineplexxATMovie } from "@waslaeuftin/cinema-providers/internal/providers/cineplex-at/types/CineplexxATMovie";
import { parseCineplexxATMovies } from "@waslaeuftin/cinema-providers/internal/providers/cineplex-at/getCineplexxATMovies";
import { getCineplexxATMovies } from "@waslaeuftin/cinema-providers/server";

const fixture = () =>
  [
    {
      id: "HO00018584",
      title: "Film",
      titleOriginalCalculated: "Original",
      directors: [" Director "],
      actors: [" Actor ", ""],
      startDate: "2026-12-16",
      runTime: 152,
      descriptionCalculated: "<p>A &amp; B</p>",
      posterImage: "https://cineplexx.at/poster.jpg",
      trailers: [{ videoUrl: "https://cineplexx.at/trailer.mp4" }],
      genres: ["Drama"],
      rating: "Ab 12 Jahren",
      availableTechCMS: [{ Description: "IMAX" }],
      availableVersCMS: [{ Description: "OmU" }],
      sessions: [
        {
          id: "1001-118846",
          showtime: "2026-12-28T19:45:00+01:00",
          screenName: "Saal 3",
          technologies: [["2D", "OV (Englisch)"]],
          attributes: [{ shortName: "OV" }],
          conceptAttributesNames: ["Dolby Atmos", null],
          isAllocatedSeating: true,
          status: "green",
        },
      ],
    },
  ] as CineplexxATMovie[];

test("AT uses actors and catalogue date on both entities and only session-specific formats", () => {
  const catalog = parseCineplexxATMovies(9, fixture());
  expect(catalog.movies[0]?.evidence).toEqual({
    originalTitle: "Original",
    director: "Director",
    cast: ["Actor"],
    runtimeMinutes: 152,
    catalogReleaseDate: "2026-12-16",
  });
  expect(catalog.showings.flat()[0]?.evidence).toEqual(
    catalog.movies[0]?.evidence,
  );
  expect(catalog.movies[0]?.sourceMetadata).toEqual({
    fallback: {
      overview: "A & B",
      posterUrl: "https://cineplexx.at/poster.jpg",
      trailerUrl: "https://cineplexx.at/trailer.mp4",
      genres: "Drama",
      certification: "Ab 12 Jahren",
    },
  });
  expect(catalog.showings.flat()[0]).toMatchObject({
    providerFilmId: "HO00018584",
    providerSessionId: "1001-118846",
    showingAdditionalData: [
      "Saal 3",
      "OV",
      "Dolby Atmos",
      "Zugewiesene Sitzplätze",
      "2D",
      "OV (Englisch)",
    ],
  });
  expect(catalog.showings.flat()[0]).not.toHaveProperty(
    "sourceMetadata.booking",
  );
});

test("AT omits malformed evidence and insecure media without guessing availability", () => {
  const films = fixture();
  const film = films[0];
  if (!film) throw new Error("Missing fixture film");
  Object.assign(film, {
    actors: null,
    directors: null,
    titleOriginalCalculated: " ",
    startDate: "2026-02-30",
    runTime: -1,
    posterImage: "http://cineplexx.at/poster.jpg",
    trailers: [{ videoUrl: "javascript:bad" }],
  });
  const catalog = parseCineplexxATMovies(9, films);
  expect(catalog.movies[0]?.evidence).toBeUndefined();
  expect(catalog.movies[0]?.sourceMetadata?.fallback).not.toHaveProperty(
    "posterUrl",
  );
  expect(catalog.movies[0]?.sourceMetadata?.fallback).not.toHaveProperty(
    "trailerUrl",
  );
});

test.skipIf(process.env.RUN_LIVE_PROVIDER_TESTS !== "1")(
  "cineplexx-at: Apollo - Das Kino",
  async () => {
    const { movies, showings } = await getCineplexxATMovies(-1, "1001");
    const flattenedShowings = showings.flat();

    console.info(
      `Got ${movies.length} movies with ${flattenedShowings.length} showings for Apollo - Das Kino`,
    );

    expect(movies.length).toBeGreaterThan(0);
    expect(flattenedShowings.length).toBeGreaterThan(0);
  },
  { timeout: 120000 },
);
