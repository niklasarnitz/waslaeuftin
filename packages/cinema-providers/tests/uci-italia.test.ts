/* eslint-disable @typescript-eslint/require-await -- HTTP fixture doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { expect, test } from "bun:test";
import moment from "moment-timezone";

import { getUciItaliaMovies } from "@waslaeuftin/cinema-providers/internal/providers/uci-italia/getUciItaliaMovies";

type Request = NonNullable<Parameters<typeof getUciItaliaMovies>[2]>;
const mapping = "uci-cinemas-bicocca-milano";
const day = (offset = 0) =>
  moment.tz("Europe/Rome").add(offset, "days").format("YYYY-MM-DD");
const node = (
  type: string,
  props: Record<string, unknown>,
  key: string | null = null,
) => ["$", type, key, props];
const html = (
  options: {
    date?: string;
    slug?: string;
    time?: string;
    session?: string;
    variant?: string;
    missing?: boolean;
    duplicate?: boolean;
    days?: string[];
    closed?: boolean;
  } = {},
) => {
  const date = options.date ?? day();
  const link = node("$L9", {
    href: `/movies/test-film/acquista/5068/${options.variant ?? "9968"}/${options.session ?? "1010110"}`,
    children: options.time ?? "21:20",
  });
  const largeText = "<p>Informazioni città\nè</p>";
  const stream =
    [
      `:HL["/style.css","style"]`,
      `a:T${Buffer.byteLength(largeText).toString(16)},${largeText}0:${JSON.stringify(node("$L1", { theatre: { id: 16, slug: options.slug ?? mapping, is_closed: options.closed ?? false } }))}`,
      `1:${JSON.stringify(node("$L2", { days: options.days ?? [day(), day(1)], selectedDay: date }))}`,
      `2:${JSON.stringify(
        node(
          "div",
          {
            id: "test-film",
            children: [
              node("h2", { children: "Film &amp; Test" }),
              node("div", {
                "data-slot": "safe-html",
                dangerouslySetInnerHTML: { __html: "<p>Source overview</p>" },
              }),
              node("div", {
                role: "img",
                style: {
                  backgroundImage: 'url("https://example.com/poster.jpg")',
                },
              }),
              node("div", {
                className: "border-b-gray-3",
                children: [
                  node("div", {
                    className: "gap-6",
                    children: [
                      node("div", { children: "3D" }),
                      node("p", { children: "ENG" }),
                    ],
                  }),
                  "$L3",
                  ...(options.duplicate ? ["$L3"] : []),
                ],
              }),
            ],
          },
          `${date}-test-film`,
        ),
      )}`,
      ...(options.missing ? [] : [`3:${JSON.stringify(link)}`]),
    ].join("\n") + "\n";
  // Flight strings may be split in the middle of a JSON record.
  const half = Math.floor(stream.length / 2);
  return [stream.slice(0, half), stream.slice(half)]
    .map(
      (part) =>
        `<script>self.__next_f.push(${JSON.stringify([1, part])})</script>`,
    )
    .join("");
};
const request =
  (body: string, status = 200): Request =>
  async () => ({ status, body });

test("UCI Italy requests every advertised day, resolves streamed sessions, and preserves source identity and metadata", async () => {
  const calls: string[] = [];
  const result = await getUciItaliaMovies(900, mapping, async (url) => {
    calls.push(url);
    const next = url.includes("?day=");
    return {
      status: 200,
      body: html({
        date: day(next ? 1 : 0),
        session: next ? "1010111" : "1010110",
        variant: next ? "9979" : "9968",
        duplicate: true,
      }),
    };
  });
  expect(calls).toEqual([
    `https://ucicinemas.it/cinema/${mapping}`,
    `https://ucicinemas.it/cinema/${mapping}?day=${day(1)}`,
  ]);
  expect(result.provider).toBe("UciItalia");
  expect(result.fetchedCinemaIds).toEqual([900]);
  expect(result.completeCinemaPrograms).toBeUndefined();
  expect(result.movies).toHaveLength(1);
  expect(result.movies[0]).toMatchObject({
    providerFilmId: "test-film",
    name: "Film & Test",
    sourceMetadata: {
      theatreId: 16,
      fallback: {
        overview: "Source overview",
        posterUrl: "https://example.com/poster.jpg",
      },
    },
  });
  expect(result.showings).toHaveLength(2);
  expect(result.showings[0]).toMatchObject({
    providerSessionId: "5068:1010110",
    bookingUrl:
      "https://ucicinemas.it/movies/test-film/acquista/5068/9968/1010110",
    showingAdditionalData: ["3D", "ENG"],
    sourceMetadata: {
      variantFilmId: "9968",
      nativeSessionId: "1010110",
      timezone: "Europe/Rome",
    },
  });
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    moment.tz(`${day()} 21:20`, "Europe/Rome").toISOString(),
  );
});

test("UCI Italy sends every request through the UCI proxy", async () => {
  const previous = process.env.UCI_PROXY_URL;
  process.env.UCI_PROXY_URL = "http://proxy.invalid:3128";
  const proxies: unknown[] = [];
  try {
    await getUciItaliaMovies(
      900,
      mapping,
      async (url, _headers, _method, proxy) => {
        proxies.push(proxy);
        const next = url.includes("?day=");
        return {
          status: 200,
          body: html({
            date: day(next ? 1 : 0),
            session: next ? "1010111" : "1010110",
          }),
        };
      },
    );
  } finally {
    if (previous === undefined) delete process.env.UCI_PROXY_URL;
    else process.env.UCI_PROXY_URL = previous;
  }
  expect(proxies).toEqual([
    "http://proxy.invalid:3128",
    "http://proxy.invalid:3128",
  ]);
});

test("UCI Italy rejects invalid mapping before requesting", async () => {
  for (const value of [
    "16",
    "https://www.ucicinemas.it/cinema/foo",
    "../foo",
    `${mapping}?day=foo`,
    "",
  ]) {
    let called = false;
    await expect(
      getUciItaliaMovies(900, value, async () => {
        called = true;
        return { status: 200, body: html() };
      }),
    ).rejects.toThrow();
    expect(called).toBe(false);
  }
});

test("UCI Italy fails closed on HTTP errors, challenges, missing streamed records, wrong venue and malformed times", async () => {
  for (const body of [
    "<html>Challenge</html>",
    html({ missing: true }),
    html({ slug: "uci-cinemas-other" }),
    html({ closed: true }),
    html({ time: "25:61" }),
    html({ session: "bad" }),
    html({ days: [] }),
    html({ days: [day(-1)] }),
    html({ days: [day(), day()] }),
  ]) {
    await expect(
      getUciItaliaMovies(900, mapping, request(body)),
    ).rejects.toThrow();
  }
  await expect(
    getUciItaliaMovies(900, mapping, request(html(), 403)),
  ).rejects.toThrow("status code 403");
});

test("UCI Italy fails instead of returning a partial catalog when later days fail or ignore day selection", async () => {
  let count = 0;
  await expect(
    getUciItaliaMovies(900, mapping, async () => ({
      status: ++count === 1 ? 200 : 500,
      body: html(),
    })),
  ).rejects.toThrow("status code 500");
  await expect(
    getUciItaliaMovies(900, mapping, request(html())),
  ).rejects.toThrow();
});

test("UCI Italy rejects conflicting native sessions across dates", async () => {
  await expect(
    getUciItaliaMovies(900, mapping, async (url) => ({
      status: 200,
      body: html({ date: url.includes("?day=") ? day(1) : day() }),
    })),
  ).rejects.toThrow();
});
