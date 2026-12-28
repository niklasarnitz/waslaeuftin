/* eslint-disable @typescript-eslint/no-non-null-assertion -- Known fixture shapes. */
/* eslint-disable @typescript-eslint/require-await -- HTTP fixture doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { expect, spyOn, test } from "bun:test";
import moment from "moment-timezone";

import { getPicturehouseMovies } from "@waslaeuftin/cinema-providers/internal/providers/picturehouse/getPicturehouseMovies";

type Request = NonNullable<Parameters<typeof getPicturehouseMovies>[2]>;
const fixture = (date: string, venue = "022", allocated = true) => {
  const session = {
    CinemaId: venue,
    ScheduledFilmId: "HO00018566",
    SessionId: date.replaceAll("-", ""),
    Showtime: `${date}T12:15:00`,
    date_f: date,
    time: "12:15",
    ScreenName: "Screen 1",
    SessionAttributesNames: ["70mm", "2D", "Sub Cinema"],
    attributes: [
      {
        attribute: "Sub Cinema",
        attribute_full: "Subtitled",
        description: "Original language with English subtitles",
      },
    ],
    IsAllocatedSeating: allocated,
    SoldoutStatus: "0",
  };
  return {
    response: "success",
    movies: [
      {
        ScheduledFilmId: "HO_OTHER",
        movie_times: [],
        show_times: [{ CinemaId: "002" }],
      },
      {
        ID: "001-HO00018566",
        ScheduledFilmId: "HO00018566",
        Title: "Dune: Part Three",
        RunTime: "150",
        Rating: "12A",
        OpeningDateOriginal: "2026-12-18T00:00:00",
        image_url: "https://www.picturehouses.com/poster.jpg",
        TrailerUrl: "https://www.youtube.com/watch?v=kH1XlwHQv9o",
        movie_times: [session, { ...session }],
      },
    ],
  };
};
type Fixture = ReturnType<typeof fixture>;
const requestFixture = (
  mutate?: (body: Fixture, day: number) => void,
  venue = "022",
): Request => {
  let day = 0;
  return async (_url, init) => {
    const date = new URLSearchParams(
      typeof init?.body === "string" ? init.body : "",
    ).get("start_date")!;
    const body = fixture(date, venue);
    mutate?.(body, day++);
    return { status: 200, text: async () => JSON.stringify(body) };
  };
};

test("Picturehouse makes seven serial uncached form POSTs and retains zero-padded IDs", async () => {
  const calls: string[] = [];
  let active = false;
  const request: Request = async (url, init) => {
    expect(active).toBe(false);
    active = true;
    expect(url).toBe("https://www.picturehouses.com/api/get-movies-ajax");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    const form = new URLSearchParams(
      typeof init?.body === "string" ? init.body : "",
    );
    expect(form.get("cinema_id")).toBe("022");
    expect(form.get("filters")).toBe("");
    const date = form.get("start_date")!;
    calls.push(date);
    await Promise.resolve();
    active = false;
    return { status: 200, text: async () => JSON.stringify(fixture(date)) };
  };
  const result = await getPicturehouseMovies(800, "022", request);
  expect(calls).toEqual(
    Array.from({ length: 7 }, (_, day) =>
      moment.tz("Europe/London").add(day, "days").format("YYYY-MM-DD"),
    ),
  );
  expect(result.provider).toBe("Picturehouse");
  expect(result.fetchedCinemaIds).toEqual([800]);
  expect(result.movies).toHaveLength(1);
  expect(result.showings).toHaveLength(7);
  expect(result.movies[0]?.evidence).toEqual({
    runtimeMinutes: 150,
    youtubeTrailerIds: ["kH1XlwHQv9o"],
  });
  expect(result.movies[0]?.sourceMetadata?.fallback).toMatchObject({
    posterUrl: "https://www.picturehouses.com/poster.jpg",
    certification: "12A",
  });
  expect(result.showings[0]).toMatchObject({
    providerFilmId: "HO00018566",
    providerSessionId: `022:${calls[0]?.replaceAll("-", "")}`,
    bookingUrl: "https://www.picturehouses.com/cinema/picturehouse-central",
    sourceMetadata: {
      checkoutUrl: `https://web.picturehouses.com/order/showtimes/022-${calls[0]?.replaceAll("-", "")}/seats`,
    },
    showingAdditionalData: [
      "Screen 1",
      "70mm",
      "2D",
      "Sub Cinema",
      "Subtitled",
    ],
  });
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    moment.tz(`${calls[0]}T12:15:00`, "Europe/London").toISOString(),
  );
  expect(result.completeCinemaPrograms).toHaveLength(7);
  for (const window of result.completeCinemaPrograms ?? []) {
    expect(window.to).toBeInstanceOf(Date);
    expect(window.to!.valueOf()).toBeGreaterThan(window.from.valueOf());
  }
  await getPicturehouseMovies(800, "022", request);
  expect(calls).toHaveLength(14);
});

test("unallocated Arts Cambridge sessions use /tickets with 002 unchanged", async () => {
  const result = await getPicturehouseMovies(
    801,
    "002",
    requestFixture((body) => {
      for (const session of body.movies[1]!.movie_times)
        session.IsAllocatedSeating = false;
    }, "002"),
  );
  expect(result.showings[0]?.bookingUrl).toBe(
    "https://www.picturehouses.com/cinema/arts-picturehouse-cambridge",
  );
  expect(result.showings[0]?.sourceMetadata?.checkoutUrl).toMatch(
    /\/002-\d+\/tickets$/,
  );
});

test("an exhausted current day still fetches all seven dates but cannot withdraw today's slots", async () => {
  let calls = 0;
  const result = await getPicturehouseMovies(
    800,
    "022",
    requestFixture((body, day) => {
      calls++;
      if (day === 0) body.movies = [];
    }),
  );
  expect(calls).toBe(7);
  expect(result.showings).toHaveLength(6);
  expect(result.completeCinemaPrograms).toHaveLength(6);
  expect(result.completeCinemaPrograms?.[0]?.from.valueOf()).toBeGreaterThan(
    Date.now(),
  );
  expect(JSON.stringify(result)).not.toContain("bookingVerification");
});

test("any failed or empty future day rejects the whole seven-day result", async () => {
  for (const day of [1, 3, 6]) {
    await expect(
      getPicturehouseMovies(
        800,
        "022",
        requestFixture((body, current) => {
          if (current === day) body.movies = [];
        }),
      ),
    ).rejects.toThrow("empty programme");
  }
  for (const status of [403, 429, 500]) {
    await expect(
      getPicturehouseMovies(800, "022", async () => ({
        status,
        text: async () => "denied",
      })),
    ).rejects.toThrow(`HTTP ${status}`);
  }
  for (const body of [
    "<html>Page Expired</html>",
    "{}",
    '{"response":"failure","movies":[]}',
    '{"response":"success","movies":null}',
  ]) {
    await expect(
      getPicturehouseMovies(800, "022", async () => ({
        status: 200,
        text: async () => body,
      })),
    ).rejects.toThrow();
  }
  await expect(
    getPicturehouseMovies(800, "022", async () => {
      throw new Error("timeout");
    }),
  ).rejects.toThrow("timeout");
});

test("rejects malformed dates, wrong venues, missing IDs and conflicting duplicates", async () => {
  const mutations: ((body: Fixture) => void)[] = [
    (body) => {
      body.movies[1]!.Title = "";
    },
    (body) => {
      body.movies[1]!.RunTime = "unknown";
    },
    (body) => {
      body.movies[1]!.movie_times[0]!.CinemaId = "002";
    },
    (body) => {
      body.movies[1]!.movie_times[0]!.SessionId = "";
    },
    (body) => {
      body.movies[1]!.movie_times[0]!.ScheduledFilmId = "HO_WRONG";
    },
    (body) => {
      body.movies[1]!.movie_times[0]!.date_f = "2026-02-30";
    },
    (body) => {
      body.movies[1]!.movie_times[0]!.Showtime = "2026-02-30T12:15:00";
    },
    (body) => {
      body.movies[1]!.movie_times[0]!.time = "11:15";
    },
    (body) => {
      body.movies[1]!.movie_times[0]!.Showtime = `${body.movies[1]!.movie_times[0]!.date_f}T25:15:00`;
    },
    (body) => {
      body.movies[1]!.movie_times[0]!.ScreenName = "Different room";
    },
    (body) => {
      body.movies.push({ ...body.movies[1]!, Title: "Conflicting title" });
    },
  ];
  for (const mutate of mutations)
    await expect(
      getPicturehouseMovies(800, "022", requestFixture(mutate)),
    ).rejects.toThrow();
});

test("configuration validation runs before network", async () => {
  let calls = 0;
  const request: Request = async () => {
    calls++;
    throw new Error("must not fetch");
  };
  for (const venue of [
    "22",
    "../../admin",
    "022?x=1",
    "",
    "https://example.com",
  ])
    await expect(getPicturehouseMovies(800, venue, request)).rejects.toThrow(
      "configuration",
    );
  await expect(getPicturehouseMovies(0, "022", request)).rejects.toThrow(
    "configuration",
  );
  expect(calls).toBe(0);
});

test("uses London winter/summer offsets and rejects DST gap and repeated-hour sessions", async () => {
  for (const [date, expected] of [
    ["2026-12-28", "12:15"],
    ["2026-07-01", "11:15"],
  ]) {
    const clock = spyOn(Date, "now").mockReturnValue(
      Date.parse(`${date}T00:00:00Z`),
    );
    try {
      const result = await getPicturehouseMovies(800, "022", requestFixture());
      expect(result.showings[0]?.dateTime.toISOString()).toBe(
        `${date}T${expected}:00.000Z`,
      );
    } finally {
      clock.mockRestore();
    }
  }
  for (const date of ["2026-03-29", "2026-10-25"]) {
    const clock = spyOn(Date, "now").mockReturnValue(
      Date.parse(`${date}T00:00:00Z`),
    );
    try {
      await expect(
        getPicturehouseMovies(
          800,
          "022",
          requestFixture((body) => {
            for (const session of body.movies[1]!.movie_times) {
              session.Showtime = `${session.date_f}T01:30:00`;
              session.time = "01:30";
            }
          }),
        ),
      ).rejects.toThrow();
    } finally {
      clock.mockRestore();
    }
  }
});
