/* eslint-disable @typescript-eslint/no-non-null-assertion -- Known fixture shapes. */
/* eslint-disable @typescript-eslint/require-await -- HTTP fixture doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { expect, spyOn, test } from "bun:test";
import moment from "moment-timezone";

import { getTheLightMovies } from "@waslaeuftin/cinema-providers/internal/providers/the-light/getTheLightMovies";

type Request = NonNullable<Parameters<typeof getTheLightMovies>[2]>;
const key = (day: number) =>
  moment.tz("Europe/London").add(day, "days").format("YYYYMMDD");
const session = (boid = "85666") => ({
  BOID: boid,
  Display: "10.20",
  Url: "",
  CssClass: "availGreen",
  Sort: "1020",
  Native: true,
  Format: 3,
  FormatDisplay: "IMAX",
  Collections: [
    { ID: 7205, Title: "Audio Description", Block: "A" },
    { ID: 7253, Title: "IMAX", Block: "" },
  ],
});
const film = () => ({
  ID: 18763,
  MovieId: "HO00003185",
  Title: "Dune: Part Three",
  Url: "/dune-part-three",
  Runtime: "2h 31m",
  Summary: "A &amp; B",
  Cert: "12A",
  Language: "",
  Dates: [{ Key: key(1), Sessions: [session(), session()] }],
});
const html = (films = [film()], dates = [key(0), key(1), key(2)]) =>
  `${dates.map((date) => `<a data-action="show-day" data-arg="${date}"></a>`).join("")}<script>var __guideData = ${JSON.stringify(films)};\n</script>`;
const response =
  (body: string, status = 200): Request =>
  async () => ({ status, text: async () => body });

test("The Light reads one public guide, native identities, source metadata and explicit tags", async () => {
  const calls: string[] = [];
  const result = await getTheLightMovies(
    900,
    "cambridge",
    async (url, init) => {
      calls.push(url);
      expect(init?.redirect).toBe("error");
      expect(init?.headers).toEqual({ Accept: "text/html" });
      return { status: 200, text: async () => html() };
    },
  );
  expect(calls).toEqual(["https://cambridge.thelight.co.uk/cinema/guide"]);
  expect(result.provider).toBe("TheLight");
  expect(result.fetchedCinemaIds).toEqual([900]);
  expect(result.movies).toHaveLength(1);
  expect(result.movies[0]).toMatchObject({
    name: "Dune: Part Three",
    providerFilmId: "HO00003185",
    evidence: { runtimeMinutes: 151 },
    sourceMetadata: {
      programmeId: 18763,
      fallback: { overview: "A & B", certification: "12A" },
    },
  });
  expect(result.showings).toHaveLength(1);
  expect(result.showings[0]).toMatchObject({
    providerSessionId: "cambridge:85666",
    bookingUrl: "https://cambridge.thelight.co.uk/#!book/cinema/85666",
    showingAdditionalData: ["IMAX", "Audio Description"],
    sourceMetadata: {
      session: {
        CssClass: "availGreen",
        Collections: [
          { ID: 7205, Title: "Audio Description", Block: "A" },
          { ID: 7253, Title: "IMAX", Block: "" },
        ],
      },
    },
  });
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    moment
      .tz(`${key(1)} 10:20`, "YYYYMMDD HH:mm", "Europe/London")
      .toISOString(),
  );
  // Advertised empty dates do not become replacement windows.
  expect(result.completeCinemaPrograms).toHaveLength(1);
  expect(result.completeCinemaPrograms?.[0]?.from.toISOString()).toBe(
    moment.tz(key(1), "YYYYMMDD", "Europe/London").toISOString(),
  );
  expect(result.completeCinemaPrograms?.[0]?.to?.toISOString()).toBe(
    moment.tz(key(2), "YYYYMMDD", "Europe/London").toISOString(),
  );
});

test("Stockport uses its own booking origin and session namespace; no cached result", async () => {
  let calls = 0;
  const request: Request = async () => {
    calls++;
    return { status: 200, text: async () => html() };
  };
  for (let i = 0; i < 2; i++) {
    const result = await getTheLightMovies(901, "stockport", request);
    expect(result.showings[0]?.providerSessionId).toBe("stockport:85666");
    expect(result.showings[0]?.bookingUrl).toBe(
      "https://stockport.thelight.co.uk/#!book/cinema/85666",
    );
  }
  expect(calls).toBe(2);
});

test("rejects unsafe venue hosts before HTTP", async () => {
  let calls = 0;
  const request: Request = async () => {
    calls++;
    throw new Error("must not fetch");
  };
  for (const slug of [
    "new-brighton",
    "cambridge.evil.com",
    "../admin",
    "CAMBRIDGE",
    "unknown",
    "https://cambridge.thelight.co.uk",
  ])
    await expect(getTheLightMovies(900, slug, request)).rejects.toThrow(
      "configuration",
    );
  await expect(getTheLightMovies(-1, "cambridge", request)).rejects.toThrow(
    "configuration",
  );
  expect(calls).toBe(0);
});

test("never evaluates JavaScript or returns success for challenge/error/empty pages", async () => {
  for (const status of [403, 429, 500])
    await expect(
      getTheLightMovies(900, "cambridge", response("denied", status)),
    ).rejects.toThrow(`HTTP ${status}`);
  for (const body of [
    "",
    "<html>challenge</html>",
    html([]),
    html().replace(
      "var __guideData = ",
      "var __guideData = (globalThis.hacked = true, ",
    ),
    html().replace(";\n", "; globalThis.hacked = true;\n"),
    html() + html(),
  ])
    await expect(
      getTheLightMovies(900, "cambridge", response(body)),
    ).rejects.toThrow();
  await expect(
    getTheLightMovies(900, "cambridge", async () => {
      throw new Error("timeout");
    }),
  ).rejects.toThrow("timeout");
});

test("rejects malformed and conflicting identities without partial replacement", async () => {
  const mutations: ((value: ReturnType<typeof film>) => void)[] = [
    (value) => {
      value.MovieId = "";
    },
    (value) => {
      value.Title = "";
    },
    (value) => {
      value.Url = "https://evil.example/film";
    },
    (value) => {
      value.Runtime = "TBA";
    },
    (value) => {
      value.Dates[0]!.Key = "20260230";
    },
    (value) => {
      value.Dates[0]!.Key = key(10);
    },
    (value) => {
      value.Dates[0]!.Sessions[0]!.Sort = "2520";
    },
    (value) => {
      value.Dates[0]!.Sessions[0]!.Display = "11.20";
    },
    (value) => {
      value.Dates[0]!.Sessions[0]!.BOID = "";
    },
    (value) => {
      value.Dates[0]!.Sessions[0]!.BOID = "1/#bad";
    },
    (value) => {
      value.Dates[0]!.Sessions[0]!.Native = false;
    },
    (value) => {
      value.Dates[0]!.Sessions[0]!.Url = "https://example.com";
    },
    (value) => {
      value.Dates[0]!.Sessions[0]!.FormatDisplay = "2D";
    },
  ];
  for (const mutate of mutations) {
    const value = film();
    mutate(value);
    await expect(
      getTheLightMovies(900, "cambridge", response(html([value]))),
    ).rejects.toThrow();
  }
  await expect(
    getTheLightMovies(
      900,
      "cambridge",
      response(html([film(), { ...film(), Title: "Conflicting title" }])),
    ),
  ).rejects.toThrow("conflicting film");
});

test("coverage is bounded and disjoint, not filled across missing programme days", async () => {
  const value = film();
  value.Dates.push({ Key: key(4), Sessions: [session("98765")] });
  const result = await getTheLightMovies(
    900,
    "cambridge",
    response(html([value], [key(1), key(2), key(4)])),
  );
  expect(result.completeCinemaPrograms).toHaveLength(2);
  await expect(
    getTheLightMovies(
      900,
      "cambridge",
      response(html([film()], [key(-1), key(1)])),
    ),
  ).rejects.toThrow("coverage");
  await expect(
    getTheLightMovies(
      900,
      "cambridge",
      response(html([film()], [key(1), key(14)])),
    ),
  ).rejects.toThrow("coverage");
});

test("expired BOID-less shows are omitted entirely and never authorize an empty-day overwrite", async () => {
  const value = film();
  value.Dates.push({
    Key: key(0),
    Sessions: [
      { ...session(""), Sort: "0000", Display: "00.00" },
      { ...session(""), Sort: "0001", Display: "00.01" },
    ],
  });
  const clock = spyOn(Date, "now").mockReturnValue(
    moment.tz("Europe/London").startOf("day").add(12, "hours").valueOf(),
  );
  try {
    const result = await getTheLightMovies(
      900,
      "cambridge",
      response(html([value])),
    );
    expect(result.showings).toHaveLength(1);
    expect(
      result.showings.every((showing) => !!showing.providerSessionId),
    ).toBe(true);
    expect(result.completeCinemaPrograms).toHaveLength(1);
    expect(result.completeCinemaPrograms?.[0]?.from.valueOf()).toBeGreaterThan(
      Date.now(),
    );
    expect(JSON.stringify(result)).not.toContain("bookingVerification");
    const expiredOnly = { ...film(), Dates: [value.Dates[1]!] };
    await expect(
      getTheLightMovies(900, "cambridge", response(html([expiredOnly]))),
    ).rejects.toThrow("empty programme");
  } finally {
    clock.mockRestore();
  }
});

test("London DST gaps and ambiguous hours fail the whole guide instead of shifting a screening", async () => {
  for (const date of ["2026-03-29", "2026-10-25"]) {
    const clock = spyOn(Date, "now").mockReturnValue(
      Date.parse(`${date}T00:00:00Z`),
    );
    try {
      const value = film();
      value.Dates = [
        {
          Key: key(0),
          Sessions: [{ ...session(), Sort: "0130", Display: "01.30" }],
        },
      ];
      await expect(
        getTheLightMovies(900, "cambridge", response(html([value]))),
      ).rejects.toThrow();
    } finally {
      clock.mockRestore();
    }
  }
});
