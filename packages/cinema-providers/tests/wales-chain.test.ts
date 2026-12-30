/* eslint-disable @typescript-eslint/require-await -- HTTP fixture doubles. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { expect, test } from "bun:test";

import { createWelshChainClient } from "@waslaeuftin/cinema-providers/internal/providers/wales/chain";

// Reduced fixtures retain the dated frames/panels and booking markup observed
// on the four official venue programmes, without unrelated page scripts.
const merlin = (venue = "rhyl", date = "2026-12-29", time = "10:30") => `
<div class="films_on_day"><div data-frame="full"><div class="filmCard full" data-film="112291-hexed"><h2>Hexed</h2></div></div>
<div data-frame="${date}"><div class="filmCard" data-film="112291-hexed">
<div class="img" data-src="https://www.merlincinemas.co.uk/media/film_images/112291/poster.jpg"><h2>Hexed</h2><div data-cert="PG"></div>
<div class="times"><a href="https://merlin${venue}.admit-one.eu/?p=tickets&amp;perfCode=6392"><img title="Relaxed screening">${time}</a></div></div></div></div></div>`;
const picturedrome = (label = "Tomorrow", time = "16:00") => `
<div id="scheduleTabs"><button data-target="0">${label}</button></div>
<div id="panel0" class="tab-content"><div class="grid grid-flow-col">
<img src="/filmimages/small/115555.jpg"><h2><a href="event/115555">Dune &amp; Friends</a></h2>
<p>Running time: <span>152 mins</span></p>
<a class="perfButton" href="https://pdblack.admit-one.eu/tickets/?perfCode=114825"><span><i class="a1-event-audio-described"></i></span><span>${time}</span></a>
</div></div>`;
const reel = (date = "20261229", time = "12:45") => `
<div class="nowshowing_film_box_outer nowshowingslider_${date}">
<div class="reel_title"><h2><a href="https://reelcinemas.co.uk/port-talbot/film/3759/dune-part-three/">Dune: Part Three</a></h2></div>
<p class="run_time">Running time: <span>150 mins</span></p>
${["mobile-hide", "desktop-hide"].map((style) => `<div class="show_time_group ${style}"><div class="show_time_button_wrap"><a class="show_time_in" href="https://reelcinemas.co.uk/port-talbot/booknow/35201/">${time}</a><div class="show_time_label">Movie Madness</div></div></div>`).join("")}</div>`;
type Provider = Parameters<
  ReturnType<typeof createWelshChainClient>["getMovies"]
>[1];
const fixtures: [Provider, string, string, string][] = [
  ["Merlin", "rhyl", merlin(), "https://rhyl.merlincinemas.co.uk/"],
  [
    "Merlin",
    "prestatyn",
    merlin("prestatyn"),
    "https://prestatyn.merlincinemas.co.uk/",
  ],
  [
    "Picturedrome",
    "blackwood",
    picturedrome(),
    "https://blackwood.picturedromecinemas.co.uk/",
  ],
  [
    "Reel",
    "port-talbot",
    reel(),
    "https://reelcinemas.co.uk/port-talbot/whatson/",
  ],
];
const client = (body: string, status = 200, clock = "2026-12-28T12:00:00Z") =>
  createWelshChainClient(
    async () => ({ status, body }),
    () => new Date(clock),
  );

for (const [provider, venue, html, url] of fixtures) {
  test(`${provider} ${venue}: reads only the official programme with stable identities and no coverage`, async () => {
    const calls: string[] = [];
    const result = await createWelshChainClient(
      async (source, headers) => {
        calls.push(source);
        expect(headers).toEqual({ Accept: "text/html" });
        return { status: 200, body: html };
      },
      () => new Date("2026-12-28T12:00:00Z"),
    ).getMovies(900, provider, venue);
    expect(calls).toEqual([url]);
    expect(result.fetchedCinemaIds).toEqual([900]);
    expect(result.cinemaSourceKeys).toEqual({ 900: venue });
    expect(result.completeCinemaPrograms).toBeUndefined();
    expect(result.movies).toHaveLength(1);
    expect(result.showings).toHaveLength(1);
    expect(result.showings[0]?.providerSessionId).toBe(
      `${venue}:${provider === "Merlin" ? "6392" : provider === "Reel" ? "35201" : "114825"}`,
    );
    expect(result.showings[0]?.dateTime.toISOString()).toBe(
      `2026-12-29T${provider === "Merlin" ? "10:30" : provider === "Reel" ? "12:45" : "16:00"}:00.000Z`,
    );
    expect(result.showings[0]?.showingAdditionalData).toContain(
      provider === "Merlin"
        ? "Relaxed screening"
        : provider === "Reel"
          ? "Movie Madness"
          : "Audio description",
    );
    expect(result.movies[0]?.providerFilmId).toBe(
      provider === "Merlin"
        ? "112291"
        : provider === "Reel"
          ? "3759"
          : "115555",
    );
    if (provider !== "Merlin")
      expect(result.movies[0]?.evidence?.runtimeMinutes).toBe(
        provider === "Reel" ? 150 : 152,
      );
    const again = await client(html).getMovies(900, provider, venue);
    expect(again.showings[0]?.providerSessionId).toBe(
      result.showings[0]?.providerSessionId,
    );
  });

  test(`${provider} ${venue}: rejects unsafe/missing performance links and conflicting duplicates`, async () => {
    const host =
      provider === "Merlin"
        ? `merlin${venue}.admit-one.eu`
        : provider === "Reel"
          ? "reelcinemas.co.uk/port-talbot/booknow"
          : "pdblack.admit-one.eu";
    for (const bad of [
      html.replaceAll(host, "evil.example"),
      html.replaceAll(/(perfCode=|booknow\/)\d+/g, "$1bad"),
      html.replaceAll(`https://${host}`, `http://${host}`),
    ]) {
      await expect(client(bad).getMovies(900, provider, venue)).rejects.toThrow(
        "booking URL",
      );
    }
    const firstTime =
      provider === "Merlin" ? "10:30" : provider === "Reel" ? "12:45" : "16:00";
    // Keep a single tab map for Picturedrome, but duplicate its card.
    const extra =
      provider === "Picturedrome"
        ? html.slice(html.indexOf('<div id="panel0"'))
        : html;
    await expect(
      client(html + extra.replaceAll(firstTime, "17:00")).getMovies(
        900,
        provider,
        venue,
      ),
    ).rejects.toThrow("conflicting session");
  });

  test(`${provider} ${venue}: rejects failures, challenge pages and empty programmes`, async () => {
    for (const status of [403, 429, 500])
      await expect(
        client(html, status).getMovies(900, provider, venue),
      ).rejects.toThrow(`HTTP ${status}`);
    for (const body of [
      "",
      "<html>challenge</html>",
      html.replaceAll(/<a[^>]*>[\s\S]*?<\/a>/g, ""),
    ])
      await expect(
        client(body).getMovies(900, provider, venue),
      ).rejects.toThrow();
  });
}

test("only Reel goes through the home proxy", async () => {
  const previous = process.env.UCI_PROXY_URL;
  process.env.UCI_PROXY_URL = "http://proxy.invalid:3128";
  const proxies: unknown[] = [];
  try {
    for (const [provider, venue, html] of fixtures)
      await createWelshChainClient(
        async (_url, _headers, _method, proxy) => {
          proxies.push([provider, proxy]);
          return { status: 200, body: html };
        },
        () => new Date("2026-12-28T12:00:00Z"),
      ).getMovies(900, provider, venue);
  } finally {
    if (previous === undefined) delete process.env.UCI_PROXY_URL;
    else process.env.UCI_PROXY_URL = previous;
  }
  expect(proxies).toEqual(
    fixtures.map(([provider]) => [
      provider,
      provider === "Reel" ? "http://proxy.invalid:3128" : undefined,
    ]),
  );
});

test("configuration is allowlisted before any request", async () => {
  let calls = 0;
  const source = createWelshChainClient(async () => {
    calls++;
    throw new Error("not reached");
  });
  for (const [provider, venue] of [
    ["Merlin", "../rhyl"],
    ["Merlin", "blackwood"],
    ["Picturedrome", "rhyl"],
    ["Reel", "port-talbot.evil.example"],
  ] as const)
    await expect(source.getMovies(900, provider, venue)).rejects.toThrow(
      "configuration",
    );
  await expect(source.getMovies(0, "Merlin", "rhyl")).rejects.toThrow(
    "configuration",
  );
  expect(calls).toBe(0);
});

test("London summer times, DST gaps and repeated hours use the strict shared parser", async () => {
  const summer = await client(merlin("rhyl", "2027-07-01")).getMovies(
    900,
    "Merlin",
    "rhyl",
  );
  expect(summer.showings[0]?.dateTime.toISOString()).toBe(
    "2027-07-01T09:30:00.000Z",
  );
  for (const date of ["2027-03-28", "2027-10-31", "2027-02-30"]) {
    await expect(
      client(merlin("rhyl", date, "01:30")).getMovies(900, "Merlin", "rhyl"),
    ).rejects.toThrow();
    await expect(
      client(reel(date.replaceAll("-", ""), "01:30")).getMovies(
        900,
        "Reel",
        "port-talbot",
      ),
    ).rejects.toThrow();
  }
});

test("Picturedrome resolves year rollover and rejects mismatched, missing and duplicate tabs", async () => {
  const result = await client(picturedrome("Fri 01 Jan")).getMovies(
    900,
    "Picturedrome",
    "blackwood",
  );
  expect(result.showings[0]?.dateTime.toISOString()).toBe(
    "2027-01-01T16:00:00.000Z",
  );
  for (const body of [
    picturedrome("Thu 01 Jan"),
    picturedrome(""),
    picturedrome() +
      '<div id="scheduleTabs"><button data-target="0">Tomorrow</button></div>',
    picturedrome().replace('id="panel0"', 'id="panel9"'),
  ])
    await expect(
      client(body).getMovies(900, "Picturedrome", "blackwood"),
    ).rejects.toThrow();
});

test("duplicate booking parameters, missing identities, conflicting films and invalid times fail closed", async () => {
  for (const body of [
    merlin().replace("perfCode=6392", "perfCode=6392&amp;perfCode=6393"),
    merlin().replaceAll("112291-hexed", "bad"),
    merlin().replace("10:30", "25:30"),
    merlin().replace("10:30", "10:30 11:30"),
    merlin() +
      merlin()
        .replace("<h2>Hexed</h2>", "<h2>Other</h2>")
        .replaceAll("<h2>Hexed</h2>", "<h2>Other</h2>"),
  ])
    await expect(
      client(body).getMovies(900, "Merlin", "rhyl"),
    ).rejects.toThrow();
});
