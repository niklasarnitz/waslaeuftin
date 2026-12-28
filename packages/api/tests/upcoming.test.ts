import { expect, spyOn, test } from "bun:test";

import { fetchUpcomingMovies } from "../src/tmdb";

test("Up Next isolates simultaneous and cached releases by market and language", async () => {
  const originalKey = process.env.TMDB_API_KEY;
  process.env.TMDB_API_KEY = "test";
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: Parameters<typeof fetch>[0]) => {
        const params = new URL(
          input instanceof Request ? input.url : String(input),
        ).searchParams;
        return Promise.resolve(
          Response.json({
            results: [
              {
                id: 1,
                title: `${params.get("region")}/${params.get("language")}`,
              },
            ],
          }),
        );
      },
      { preconnect: fetch.preconnect },
    ),
  );
  try {
    const results = await Promise.all([
      fetchUpcomingMovies("AT", "en"),
      fetchUpcomingMovies("AT", "de"),
      fetchUpcomingMovies("GB", "de"),
      fetchUpcomingMovies("GB"),
    ]);
    expect(results.map((movies) => movies[0]?.title)).toEqual([
      "AT/en-GB",
      "AT/de-DE",
      "GB/de-DE",
      "GB/en-GB",
    ]);
    expect((await fetchUpcomingMovies("AT", "en"))[0]?.title).toBe("AT/en-GB");
  } finally {
    request.mockRestore();
    if (originalKey === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = originalKey;
  }
});
