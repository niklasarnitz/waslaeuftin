import { expect, test } from "bun:test";

import { getDolphinMovies } from "@waslaeuftin/cinema-providers/internal/providers/dolphin/getDolphinMovies";

const show = {
  showID: 456,
  movie: { data: 123, text: "Film &amp; Musik" },
  date: { data: "2026-07-12" },
  time: { data: "20:15" },
  seatingVariant: 7,
  version: "3D OV",
};
const request = (shows: unknown[]) => () =>
  Promise.resolve({
    status: 200,
    body: `<script>const replay = ${JSON.stringify({ tiquicklink_load_ajax_content: JSON.stringify({ success: true, data: { shows } }) })};</script>`,
  });

test("Dolphin decodes nested public listings without claiming complete coverage", async () => {
  const catalog = await getDolphinMovies(
    1089,
    "xinedome.de",
    request([show, show]),
  );
  expect(catalog.completeCinemaPrograms).toBeUndefined();
  expect(catalog.showings).toHaveLength(1);
  expect(catalog.showings[0]).toMatchObject({
    providerFilmId: "xinedome.de:123",
    providerSessionId: "xinedome.de:456",
    dateTime: new Date("2026-07-12T18:15:00Z"),
    movieName: "Film & Musik",
    bookingUrl: "https://xinedome.de/event/?showID=456&eventID=123&a_id=7",
  });
  expect(catalog.showings[0]?.showingAdditionalData).toContain("OV");
});

test("Cinster rejects conflicting sessions and ambiguous Berlin times", async () => {
  for (const rows of [
    [],
    [show, { ...show, version: "2D" }],
    [{ ...show, date: { data: "2026-10-25" }, time: { data: "02:15" } }],
  ]) {
    const failure = await getDolphinMovies(
      1707,
      "linden-theater.de",
      request(rows),
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
  }
});
