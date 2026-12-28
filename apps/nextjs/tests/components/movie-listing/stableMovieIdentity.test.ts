import { expect, test } from "bun:test";

import { groupMoviesByTitle } from "@waslaeuftin/core/movieGrouping";
import {
  categorizeShowingTags,
  isShowingMatchingFilters,
} from "@waslaeuftin/core/showingTags";

const dateTime = new Date("2099-01-01T18:00:00Z");
const movie = (movieId?: number) => ({
  movieId,
  name: "Dune",
  coverUrl: null,
  showings: [{ id: movieId ?? 99, dateTime }],
});

test("different IDs never merge, while the same ID groups across cinemas", () => {
  const result = groupMoviesByTitle([
    { id: 1, name: "A", slug: "a", movies: [movie(10), movie(20), movie()] },
    {
      id: 2,
      name: "B",
      slug: "b",
      movies: [{ ...movie(10), name: "Alternate title" }, movie()],
    },
  ]);
  expect(result).toHaveLength(3);
  expect(result.find((entry) => entry.movieId === 10)?.showingsCount).toBe(2);
  expect(result.find((entry) => entry.movieId === 20)?.showingsCount).toBe(1);
  expect(
    result.find((entry) => entry.movieId === undefined)?.showingsCount,
  ).toBe(2);
});

test("the next showing is the earliest even when source fixtures are unsorted", () => {
  const early = new Date("2099-01-01T14:00:00Z");
  const result = groupMoviesByTitle([
    {
      id: 1,
      name: "A",
      slug: "a",
      movies: [
        {
          ...movie(10),
          showings: [
            { id: 1, dateTime },
            { id: 2, dateTime: early },
          ],
        },
      ],
    },
  ]);
  expect(result[0]?.nextShowing?.id).toBe(2);
  expect(result[0]?.nextShowingDate).toEqual(early);
});

for (const { tags, selected, expected } of [
  { tags: ["IMAX 3D"], selected: ["IMAX", "3D"], expected: true },
  { tags: ["IMAX"], selected: ["3D"], expected: false },
  { tags: ["3D"], selected: ["IMAX"], expected: false },
  { tags: ["OV"], selected: ["OV"], expected: true },
  { tags: ["OmU"], selected: ["OV"], expected: false },
  { tags: ["OmU"], selected: ["OmU"], expected: true },
  { tags: ["OmEU"], selected: ["OmU", "Untertitel"], expected: true },
  { tags: ["Untertitel: Englisch"], selected: ["Englisch"], expected: false },
  {
    tags: [
      "Sprache: Englisch",
      "Rollstuhlplätze",
      "Audiodeskription",
      "Recliner",
    ],
    selected: ["Englisch", "Rollstuhl", "Audiodeskription", "Recliner"],
    expected: true,
  },
  {
    tags: ["Original Version", "35 mm", "Dolby Atmos"],
    selected: ["OV", "70mm/35mm", "Atmos"],
    expected: true,
  },
]) {
  test(`Web and Expo agree: ${tags.join(" + ")} / ${selected.join(" + ")}`, () => {
    const filters = { selectedTags: selected, timeWindow: "all" as const };
    const expo = isShowingMatchingFilters(
      dateTime,
      tags,
      filters,
      "Europe/Berlin",
    );
    const web = groupMoviesByTitle(
      [
        {
          id: 1,
          name: "A",
          slug: "a",
          movies: [
            {
              ...movie(10),
              showings: [
                {
                  id: 1,
                  dateTime,
                  rawMovieName: "Dune",
                  showingAdditionalData: tags,
                },
              ],
            },
          ],
        },
      ],
      { filters },
    );
    expect(expo).toBe(expected);
    expect(web.length > 0).toBe(expected);
  });
}

test("compact display labels do not lose the combined format's filter features", () => {
  const { prominentTags } = categorizeShowingTags([], ["IMAX 3D"]);
  expect(prominentTags).toEqual(["IMAX 3D"]);
  expect(
    isShowingMatchingFilters(dateTime, prominentTags, {
      selectedTags: ["3D", "IMAX"],
      timeWindow: "all",
    }),
  ).toBe(true);
});

test("equal titles are consistently ordered by numeric catalogue ID", () => {
  const result = groupMoviesByTitle([
    { id: 1, name: "A", slug: "a", movies: [movie(10), movie(2)] },
  ]);
  expect(result.map((entry) => entry.movieId)).toEqual([2, 10]);
});
