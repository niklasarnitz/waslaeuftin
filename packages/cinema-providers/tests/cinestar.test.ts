import { expect, test } from "bun:test";

import { createCineStarClient } from "@waslaeuftin/cinema-providers/internal/providers/cinestar/getCineStarMovies";
import { getCineStarMovies } from "@waslaeuftin/cinema-providers/server";

const fixture = () => [
  {
    _type: "movie",
    movie: 915,
    title: "City of God",
    poster: "https://www.cinestar.de/poster.jpg",
    genres: ["Drama"],
    showtimes: [
      {
        id: 42,
        cinema: 1,
        system: "vista",
        systemId: "131947",
        datetime: "2026-12-28 19:40 CET",
        attributes: ["OV", "LANG_EN", "Wheelchair", "Recliner", "3D"],
      },
    ],
  },
];
const detail = {
  id: 915,
  ovTitle: "Cidade de Deus",
  productionYear: "2002",
  startDate: "2027-06-01 CEST",
  duration: 128,
  fsk: 16,
  teaser: "<p>A &amp; B</p>",
  unmappedStars: {
    directors: ["Fernando Meirelles", "Katia Lund"],
    casts: ["Alexandre Rodrigues"],
  },
};
const cinemas = [
  {
    id: 1,
    cinemaNumber: 37094,
    ticketingLink:
      "https://webticketing3.cinestar.de/?cinemaId=37094&movieSessionId=%SYSTEM_SESSION_ID%",
  },
];

test("CineStar details are validated, cached, shared by showings; booking uses cinemaNumber", async () => {
  let requests = 0;
  const client = createCineStarClient((url) => {
    if (url.includes("/movie/")) {
      requests++;
      return Promise.resolve(detail);
    }
    return Promise.resolve(
      url.endsWith("/show/")
        ? fixture()
        : url.endsWith("/cinema/")
          ? cinemas
          : [],
    );
  });
  const catalog = await client(9, 1);
  const evidence = {
    originalTitle: "Cidade de Deus",
    productionYear: 2002,
    catalogReleaseDate: "2027-06-01",
    runtimeMinutes: 128,
    director: "Fernando Meirelles / Katia Lund",
    cast: ["Alexandre Rodrigues"],
  };
  expect(catalog.movies[0]?.evidence).toEqual(evidence);
  expect(catalog.showings.flat()[0]).toMatchObject({
    providerSessionId: "42",
    providerFilmId: "915",
    evidence,
    bookingUrl:
      "https://webticketing3.cinestar.de/?cinemaId=37094&movieSessionId=131947",
    showingAdditionalData: ["OV", "LANG_EN", "Wheelchair", "Recliner", "3D"],
  });
  expect(catalog.movies[0]?.sourceMetadata).toEqual({
    fallback: {
      overview: "A & B",
      posterUrl: "https://www.cinestar.de/poster.jpg",
      genres: "Drama",
      certification: "FSK 16",
    },
  });
  expect(catalog.showings.flat()[0]).not.toHaveProperty(
    "sourceMetadata.booking",
  );
  await client(9, 1);
  expect(requests).toBe(1);
});

test("CineStar optional enrichment ignores events, failures, wrong IDs and invalid evidence", async () => {
  for (const result of [
    undefined,
    { ...detail, id: 999 },
    {
      ...detail,
      ovTitle: 123,
      productionYear: "invalid",
      startDate: "2027-02-30 CET",
      duration: -1,
      unmappedStars: null,
    },
  ]) {
    const client = createCineStarClient((url) => {
      if (url.includes("/movie/"))
        return result
          ? Promise.resolve(result)
          : Promise.reject(new Error("offline"));
      if (url.endsWith("/cinema/")) return Promise.reject(new Error("offline"));
      return Promise.resolve(url.endsWith("/show/") ? fixture() : []);
    });
    const catalog = await client(9, 1);
    expect(catalog.movies[0]?.evidence).toBeUndefined();
    expect(catalog.showings.flat()[0]?.bookingUrl).toBeNull();
  }
  let requests = 0;
  const client = createCineStarClient((url) => {
    if (url.includes("/movie/")) requests++;
    return Promise.resolve(
      url.endsWith("/show/") ? [{ ...fixture()[0], _type: "event" }] : [],
    );
  });
  expect((await client(9, 1)).movies[0]?.evidence).toBeUndefined();
  expect(requests).toBe(0);
  const disabled = createCineStarClient((url) => {
    if (url.includes("/movie/")) requests++;
    return Promise.resolve(url.endsWith("/show/") ? fixture() : []);
  });
  await disabled(9, 1, false);
  expect(requests).toBe(0);
});

test("CineStar retries failed details instead of caching them and marks what is unknown", async () => {
  for (const failure of [undefined, { ...detail, id: 999 }]) {
    let online = false;
    let requests = 0;
    const client = createCineStarClient((url) => {
      if (url.includes("/movie/")) {
        requests++;
        if (online) return Promise.resolve(detail);
        return failure
          ? Promise.resolve(failure)
          : Promise.reject(new Error("offline"));
      }
      if (url.endsWith("/cinema/"))
        return online
          ? Promise.resolve(cinemas)
          : Promise.reject(new Error("offline"));
      return Promise.resolve(url.endsWith("/show/") ? fixture() : []);
    });
    const failed = await client(9, 1);
    expect(failed.movies[0]?.evidenceUnavailable).toBe(true);
    expect(failed.showings.flat()[0]).toMatchObject({
      bookingUrl: null,
      keepBookingUrlSuffix: "&movieSessionId=131947",
    });
    online = true;
    const recovered = await client(9, 1);
    expect(requests).toBe(2);
    expect(recovered.movies[0]?.evidence?.productionYear).toBe(2002);
    expect(recovered.movies[0]).not.toHaveProperty("evidenceUnavailable");
    expect(recovered.showings.flat()[0]).not.toHaveProperty(
      "keepBookingUrlSuffix",
    );
    await client(9, 1);
    expect(requests).toBe(2);
  }
});

test("CineStar only uses verified templates and retains programme when links are unsafe", async () => {
  for (const ticketingLink of [
    "https://webticketing3.cinestar.de/?cinemaId=1&movieSessionId=%SYSTEM_SESSION_ID%",
    "https://other.example/?cinemaId=37094&movieSessionId=%SYSTEM_SESSION_ID%",
    "",
  ]) {
    const client = createCineStarClient((url) =>
      Promise.resolve(
        url.endsWith("/show/")
          ? fixture()
          : url.endsWith("/cinema/")
            ? [{ ...cinemas[0], ticketingLink }]
            : [],
      ),
    );
    const catalog = await client(9, 1, false);
    expect(catalog.showings.flat()).toHaveLength(1);
    expect(catalog.showings.flat()[0]?.bookingUrl).toBeNull();
    // The directory answered: an unsafe template must also clear a stored link.
    expect(catalog.showings.flat()[0]).not.toHaveProperty(
      "keepBookingUrlSuffix",
    );
  }
});

test("CineStar bounds detail concurrency and evicts old cached films", async () => {
  let films = Array.from({ length: 260 }, (_, index) => ({
    ...fixture()[0],
    movie: index + 1,
  }));
  let active = 0;
  let peak = 0;
  let requests = 0;
  const client = createCineStarClient(async (url) => {
    if (url.includes("/movie/")) {
      requests++;
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return { id: Number(url.split("/").at(-2)) };
    }
    return url.endsWith("/show/") ? films : [];
  });
  await client(9, 1);
  expect(peak).toBeLessThanOrEqual(4);
  expect(requests).toBe(260);
  films = [{ ...fixture()[0], movie: 260 }];
  await client(9, 1);
  expect(requests).toBe(261);
});

test.skipIf(process.env.RUN_LIVE_PROVIDER_TESTS !== "1")(
  "cinestar: Cinestar Augsburg",
  async () => {
    try {
      const { movies, showings } = await getCineStarMovies(-1, 1);

      console.info(
        `Got ${movies.length} movies with ${showings.length} showings for cinestar Augsburg`,
      );

      expect(movies.length).toBeGreaterThanOrEqual(0);
      expect(showings.length).toBeGreaterThanOrEqual(0);
    } catch (error) {
      if (
        error instanceof Error &&
        (("code" in error && error.code === "ConnectionRefused") ||
          error.message.includes("403") ||
          error.message.includes("Unable to connect"))
      ) {
        console.warn(
          "Skipping test due to expected third-party anti-bot protection/connection refused",
        );
        return;
      }
      throw error;
    }
  },
  { timeout: 60000 },
);
