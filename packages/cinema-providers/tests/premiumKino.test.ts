import { expect, test } from "bun:test";

import { getPremiumKinoMovies } from "@waslaeuftin/cinema-providers/server";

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
