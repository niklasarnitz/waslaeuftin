import { expect, mock, test } from "bun:test";

const screening = {
  movieId: 4,
  movie: { name: "Morgen" },
  cinema: { name: "Central", country: "GERMANY", city: { slug: "berlin" } },
  rawMovieName: "Morgen (OV)",
  showingAdditionalData: ["IMAX"],
};
await mock.module("@waslaeuftin/db/client", () => ({
  db: {
    showing: {
      findMany: async () => [
        { ...screening, id: 1, dateTime: new Date("2026-06-12T15:59:00Z") },
        { ...screening, id: 2, dateTime: new Date("2026-06-12T16:00:00Z") },
        {
          ...screening,
          id: 3,
          dateTime: new Date("2026-06-12T17:00:00Z"),
          showingAdditionalData: [],
        },
        {
          ...screening,
          id: 4,
          dateTime: new Date("2026-06-12T18:00:00Z"),
          rawMovieName: "Morgen",
        },
      ],
    },
  },
}));
const { POST } = await import("@waslaeuftin/app/api/kino-abo/matches/route");

test("saved searches combine title tags, cinema labels and local time for each start", async () => {
  const request = (selectedTags: string[]) =>
    POST(
      new Request("https://waslaeuft.in/api/kino-abo/matches", {
        method: "POST",
        headers: { "x-kino-abo": "1" },
        body: JSON.stringify({
          id: crypto.randomUUID(),
          cinemaIds: [12],
          selectedTags,
          timeWindow: "18",
          frequency: "off",
          title: "",
        }),
      }),
    );
  expect(await (await request(["OV", "IMAX"])).json()).toEqual([
    {
      id: 2,
      movieId: 4,
      dateTime: "2026-06-12T16:00:00.000Z",
      name: "Morgen",
      cinema: "Central",
      slug: "berlin",
      timeZone: "Europe/Berlin",
    },
  ]);
  expect((await request(["Unknown"])).status).toBe(400);
});

test("English audio and subtitles keep their canonical saved-search tags", async () => {
  const { searchSchema, searchTagLabel } =
    await import("@waslaeuftin/helpers/savedSearch");
  const search = searchSchema.parse({
    id: crypto.randomUUID(),
    cinemaIds: [12],
    selectedTags: ["Englisch", "Untertitel"],
    timeWindow: "all",
    frequency: "off",
    title: "",
  });
  expect(search.selectedTags).toEqual(["Englisch", "Untertitel"]);
  expect(searchTagLabel("Englisch", true)).toBe("English");
  expect(searchTagLabel("Untertitel", true)).toBe("Subtitles");
  expect(searchTagLabel("Untertitel", false)).toBe("Untertitel");
});
