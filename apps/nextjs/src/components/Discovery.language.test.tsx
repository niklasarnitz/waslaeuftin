import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { RouterOutputs } from "@waslaeuftin/api";
import { EnglishContext } from "@waslaeuftin/lib/language";

const programme: RouterOutputs["cinemas"]["getDiscovery"] = [
  {
    movieId: 42,
    name: "Canonical catalogue name",
    coverUrl: null,
    tmdbId: null,
    genres: "Abenteuer, Komödie",
    runtime: 120,
    releaseDate: null,
    releases: null,
    prior: [],
    slots: [
      {
        movieId: 42,
        cinemaId: 1,
        cinemaName: "Original cinema name",
        city: "London",
        slug: "london",
        region: "GB",
        dateTime: new Date("2099-07-01T22:30:00Z"),
        rawMovieName: "Original film title",
        title: "Original film title",
        labels: [],
        recent: true,
      },
    ],
  },
];
let state = "success";
await mock.module("@waslaeuftin/trpc/react", () => ({
  api: {
    cinemas: {
      getDiscovery: {
        useQuery: () => ({
          data: state === "success" ? programme : undefined,
          isSuccess: state === "success",
          isPending: state === "pending",
          isError: state === "error",
          refetch: () => Promise.resolve(),
        }),
      },
    },
  },
}));
const { Discovery } = await import("./Discovery");

const render = (english: boolean) =>
  renderToStaticMarkup(
    <EnglishContext value={english}>
      <Discovery
        example={{ name: "London", latitude: 51.5, longitude: -0.1 }}
      />
    </EnglishContext>,
  );

test.each([true, false])(
  "discovery translates categories and cards without shifting UK dates or identifiers (English: %s)",
  (english) => {
    state = "success";
    const html = render(english);
    for (const label of english
      ? [
          "7 days around London",
          "For you",
          "New releases",
          "New locally",
          "Compare 7 days",
          "Adventure, Comedy",
          "120 min",
        ]
      : [
          "7 Tage rund um London",
          "Für dich",
          "Kinostarts",
          "Neu vor Ort",
          "7 Tage vergleichen",
          "Abenteuer, Komödie",
          "120 Min.",
        ]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("23:30");
    expect(html).not.toContain("00:30");
    expect(html).toContain("/movie/42?date=2099-07-01&amp;city=london");
    expect(html).toContain("Original film title");
    expect(html).toContain("Original cinema name");
    expect(programme[0]?.genres).toBe("Abenteuer, Komödie");
  },
);

test.each([true, false])(
  "discovery translates loading and failure states (English: %s)",
  (english) => {
    state = "pending";
    expect(render(english)).toContain(
      english ? "Loading showtimes…" : "Spielzeiten werden geladen…",
    );
    state = "error";
    const html = render(english);
    expect(html).toContain(
      english
        ? "Showtimes could not be loaded."
        : "Spielzeiten konnten nicht geladen werden.",
    );
    expect(html).toContain(english ? "Try again" : "Erneut versuchen");
  },
);
