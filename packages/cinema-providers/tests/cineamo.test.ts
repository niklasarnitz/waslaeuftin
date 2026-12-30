import { expect, test } from "bun:test";

import { getCineamoMovies } from "@waslaeuftin/cinema-providers/internal/providers/cineamo/getCineamoMovies";

const show = {
  id: 1,
  cinemaId: 1140,
  cinemaRoomId: 7,
  name: "Werwulf",
  startDatetime: "2027-01-06T19:00:00Z",
  state: "scheduled",
  cineamoMovieId: "1421903m",
  language: "eng",
  isOriginalLanguage: true,
  isSubtitled: true,
  subtitledLanguage: "deu",
  isThreeDimensional: true,
  bookingUrlExternal: "https://tickets.example/1",
};
const pages =
  (rows: unknown[][], total = rows.flat().length) =>
  (url: string | URL) => {
    const page = Number(new URL(url).searchParams.get("page"));
    return Promise.resolve({
      status: 200,
      body: JSON.stringify({
        _total_items: total,
        _page_count: rows.length,
        _embedded: { showings: rows[page - 1] },
      }),
    });
  };

test("Cineamo reads every page and keeps films and sneak previews only", async () => {
  const catalog = await getCineamoMovies(
    1838,
    "1140",
    pages([
      [show, { ...show, id: 2, name: "Yogakurs", cineamoMovieId: null }],
      [
        { ...show, id: 3, name: "Sneak Preview", cineamoMovieId: null },
        { ...show, id: 4, state: "cancelled" },
        { ...show, id: 5, cineamoMovieId: "1234t" },
        {
          ...show,
          id: 6,
          name: "Kino: Metropolis | Zeiss-Grossplanetarium",
          language: "deu",
          isSubtitled: false,
        },
      ],
    ]),
  );
  expect(catalog.showings.map((row) => row.providerSessionId)).toEqual([
    "1",
    "3",
    "6",
  ]);
  expect(catalog.showings[0]).toMatchObject({
    cinemaId: 1838,
    movieName: "Werwulf",
    dateTime: new Date("2027-01-06T19:00:00Z"),
    bookingUrl: "https://tickets.example/1",
    showingAdditionalData: ["OmU", "3D"],
    evidence: { tmdbId: 1421903 },
  });
  expect(catalog.showings[1]?.evidence).toBeUndefined();
  expect(catalog.showings[2]).toMatchObject({
    movieName: "Metropolis",
    showingAdditionalData: ["3D"],
  });
});

test("Cineamo never reports a partial or foreign programme as complete", async () => {
  for (const request of [
    pages([[show]], 2),
    pages([[show], [show]]),
    pages([[{ ...show, cinemaId: 1141 }]]),
    pages([[{ ...show, cineamoMovieId: null }]]),
    () => Promise.resolve({ status: 503, body: "" }),
  ]) {
    const failure = await getCineamoMovies(1838, "1140", request).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
  }
});
