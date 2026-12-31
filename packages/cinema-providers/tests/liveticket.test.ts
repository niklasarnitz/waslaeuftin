import { rejects } from "node:assert/strict";
import { describe, expect, test } from "bun:test";

import type { fetchTextWithBun } from "@waslaeuftin/cinema-providers/internal/fetchText";
import { getLiveTicketMovies } from "@waslaeuftin/cinema-providers/internal/providers/liveticket/getLiveTicketMovies";

const mapping = "abanoterme/cinemateatromarconi";
const origin = "https://www.liveticket.it";
const sourceUrl = `${origin}/${mapping}`;
const poster = "/bolappsvc/poster/9/22389_it.jpg";
const title = "Succederà questa notte";
const eventUrl = (id: string) => `${origin}/evento.aspx?Id=${id}`;
const slot = (id = "723449", time = "21:00", dateId = "317427_0_0_0") => `
  <div id="${dateId}_0" class="carousel-item" onclick="var selected = false;
    toggleCarouselElementSelection(this, () => selectEventInProduction('buy', '/evento.aspx?Id=${id}&amp;InstantBuy=1&amp;CallingPageUrl=${encodeURIComponent(sourceUrl)}', '', 'Vai'), () => selectEventInProduction('buy', null, null, 'Vai'), false, true);">
    <div><svg><path d='M0 0'></path></svg>${time}</div>
  </div>`;
const calendar = (
  year = "2026",
  month = "Dicembre",
  day = "Lunedì&nbsp;28",
) => `
  <div class="carousel-item" id="317427_0_0_0"><div>${year}</div><div>${month}</div><div>${day}</div></div>`;
const production = (
  sessions = calendar() + slot(),
  image = poster,
  name = title,
) => `
  <div class="Prod_EventsListItem Hide">
    <img id="ctl_imgProductionBlurred" src="${image}">
    <div id="ctl_ctlProductionTitle">${name}</div>
    <div id="ctl_ctlProductionPreview">A Oslo, Thea e Matteo attendono...</div>
    <div id="ctl_ctlLocationMultiEvent">${sessions}</div>
  </div>`;
const page = (body = production()) => `
  <link rel="canonical" href="${sourceUrl}">
  <meta property="og:url" content="http://www.liveticket.it/elenco_opere.aspx?Id=298125">
  ${body}`;
const detail = (
  data: Record<string, unknown> = {},
  category = "Cinema",
  venue = "298125",
) => `
  <span class="InfoBoxText">${category}&nbsp; | Abano Terme | Cinema Teatro Marconi</span>
  <a href="/elenco_opere.aspx?ID=${venue}">Cinema Teatro Marconi</a>
  <script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org/",
    "@type": "Event",
    name: title,
    startDate: "2026-12-28T21:00",
    url: `${origin}/evento.aspx?ID=723449`,
    location: {
      name: "Cinema Teatro Marconi",
      address: {
        streetAddress: "via S. Pio X 3",
        addressLocality: "Abano Terme (PD)",
      },
    },
    ...data,
  })}</script>`;
const requestFor =
  (
    body = page(),
    event = detail(),
    calls: string[] = [],
  ): typeof fetchTextWithBun =>
  (url) => {
    calls.push(url);
    if (url === sourceUrl) return Promise.resolve({ status: 200, body });
    if (url === eventUrl("723449"))
      return Promise.resolve({ status: 200, body: event });
    throw new Error(`Unexpected request: ${url}`);
  };

test("LiveTicket preserves film catalogue and event identities, Rome time and native venue evidence", async () => {
  const calls: string[] = [];
  const catalog = await getLiveTicketMovies(
    42,
    mapping,
    requestFor(
      page(production(calendar() + slot() + slot("723451", "18:00"))),
      detail(),
      calls,
    ),
  );
  expect(calls).toEqual([sourceUrl, eventUrl("723449")]);
  expect(catalog.provider).toBe("LiveTicket");
  expect(catalog.movies).toHaveLength(1);
  expect(catalog.movies[0]).toMatchObject({
    cinemaId: 42,
    provider: "LiveTicket",
    providerFilmId: `${mapping}:poster/9/22389_it.jpg`,
    name: title,
    sourceMetadata: {
      venueId: "298125",
      classification: "Cinema",
      classificationSourceUrl: eventUrl("723449"),
      fallback: { posterUrl: `${origin}${poster}` },
    },
  });
  expect(catalog.showings).toHaveLength(2);
  expect(catalog.showings[0]).toMatchObject({
    cinemaId: 42,
    movieName: title,
    provider: "LiveTicket",
    providerFilmId: `${mapping}:poster/9/22389_it.jpg`,
    providerSessionId: `${mapping}:723449`,
    bookingUrl: eventUrl("723449"),
    dateTime: new Date("2026-12-28T20:00:00Z"),
    sourceMetadata: { sessionId: "723449", booking: {} },
  });
  expect(catalog.completeCinemaPrograms).toBeUndefined();
});

test("deduplicates exact sessions and ignores custom theatre, music and subscription art", async () => {
  const calls: string[] = [];
  const body = page(
    production(calendar() + slot() + slot()) +
      production(calendar() + slot(), "/dati_flexa/teatro.jpg", "Commedia"),
  );
  const catalog = await getLiveTicketMovies(
    42,
    mapping,
    requestFor(body, detail(), calls),
  );
  expect(catalog.showings).toHaveLength(1);
  expect(calls).toHaveLength(2);
});

test("supports a film with one performance using the explicit event time", async () => {
  const body = page(
    production(
      `<a id='ctl_lnkInstantBuy' href='/evento.aspx?Id=723449'>Biglietti</a>`,
    ).replace("ctlLocationMultiEvent", "ctlLocationSingleEvent"),
  );
  const catalog = await getLiveTicketMovies(42, mapping, requestFor(body));
  expect(catalog.showings[0]?.dateTime.toISOString()).toBe(
    "2026-12-28T20:00:00.000Z",
  );
});

test("converts summer Rome time without depending on the machine timezone", async () => {
  const body = page(
    production(calendar("2027", "Luglio", "Giovedì 01") + slot()),
  );
  const catalog = await getLiveTicketMovies(
    42,
    mapping,
    requestFor(body, detail({ startDate: "2027-07-01T21:00" })),
  );
  expect(catalog.showings[0]?.dateTime.toISOString()).toBe(
    "2027-07-01T19:00:00.000Z",
  );
});

test("accepts an unlinked place only when both its name and city match the programme location", async () => {
  const body = page(
    production().replace(
      'id="ctl_ctlLocationMultiEvent">',
      'id="ctl_ctlLocationMultiEvent"><div id="ctl_ctlLocation">Cinema Teatro Marconi a Abano Terme (PD)</div>',
    ),
  );
  const event = detail().replace(/<a href=.*?<\/a>/, "");
  const catalog = await getLiveTicketMovies(
    42,
    mapping,
    requestFor(body, event),
  );
  expect(catalog.showings).toHaveLength(1);
  await rejects(
    getLiveTicketMovies(
      42,
      mapping,
      requestFor(body.replace("a Abano Terme", "a Another City"), event),
    ),
    /native venue location/,
  );
  await rejects(
    getLiveTicketMovies(
      42,
      mapping,
      requestFor(
        body.replace("Cinema Teatro Marconi a", "Other Cinema a"),
        event,
      ),
    ),
    /native venue location/,
  );
});

test("combines halls of one venue and reads single-session times from their event pages", async () => {
  const hall = (kind: string, name: string, sessions: string) => `
    <div id="${name}_ctlLocation${kind}Event">
      <div id="${name}_ctlLocation">Cinema ${name} a Abano Terme (PD)</div>${sessions}
    </div>`;
  const buy = (id: string) =>
    `<a id="x_lnkInstantBuy" href="/evento.aspx?Id=${id}">Biglietti</a>`;
  const programme = (second: string) =>
    page(
      production("").replace(
        '<div id="ctl_ctlLocationMultiEvent"></div>',
        hall("Single", "Sala 1", buy("500")) +
          hall("Multi", second, calendar() + slot()),
      ),
    );
  const request =
    (body: string): typeof fetchTextWithBun =>
    (url) =>
      Promise.resolve({
        status: 200,
        body:
          url === sourceUrl
            ? body
            : url === eventUrl("500")
              ? detail({ url: eventUrl("500"), startDate: "2026-12-30T18:30" })
              : detail(),
      });
  const catalog = await getLiveTicketMovies(
    42,
    mapping,
    request(programme("Sala 2")),
  );
  expect(catalog.movies).toHaveLength(1);
  expect(
    Object.fromEntries(
      catalog.showings
        .flat()
        .map((s) => [s.providerSessionId, s.dateTime.toISOString()]),
    ),
  ).toEqual({
    [`${mapping}:723449`]: "2026-12-28T20:00:00.000Z",
    [`${mapping}:500`]: "2026-12-30T17:30:00.000Z",
  });
  await rejects(
    getLiveTicketMovies(42, mapping, request(programme("Altro"))),
    /multi-venue/,
  );
});

test("keeps editions sharing a poster, but rejects unrelated titles", async () => {
  const load = (second: string) =>
    getLiveTicketMovies(42, mapping, (url) =>
      Promise.resolve({
        status: 200,
        body:
          url === sourceUrl
            ? page(
                production() +
                  production(calendar() + slot("500"), poster, second),
              )
            : url === eventUrl("500")
              ? detail({ url: eventUrl("500"), name: second })
              : detail(),
      }),
    );
  const catalog = await load(`${title} (VOS)`);
  expect(catalog.movies.map((movie) => movie.name)).toEqual([
    title,
    `${title} (VOS)`,
  ]);
  expect(catalog.showings.flat().map((s) => s.movieName)).toEqual([
    title,
    `${title} (VOS)`,
  ]);
  for (const other of ["Altro film", `${title}mente`])
    await rejects(load(other), /conflicting native film/);
});

test("ignores repeated spaces when comparing event titles", async () => {
  const name = title.replace(" ", "  ");
  const catalog = await getLiveTicketMovies(
    42,
    mapping,
    requestFor(
      page(production(calendar() + slot(), poster, name)),
      detail({ name }),
    ),
  );
  expect(catalog.movies[0]?.name).toBe(title);
});

describe("fails closed for ambiguous, invalid and unscoped programmes", () => {
  for (const [label, body, event, error] of [
    [
      "theatre category",
      page(),
      detail({}, "Eventi teatrali"),
      /FILM programme/,
    ],
    ["music category", page(), detail({}, "Concerti"), /FILM programme/],
    [
      "unrelated cinema navigation",
      page(),
      detail().replace('class="InfoBoxText"', 'class="navigation"'),
      /FILM programme/,
    ],
    ["sibling venue", page(), detail({}, "Cinema", "999"), /native venue/],
    [
      "missing venue",
      page(),
      detail().replace(/<a href=.*?<\/a>/, ""),
      /native venue/,
    ],
    [
      "title mismatch",
      page(),
      detail({ name: "Different film" }),
      /event evidence/,
    ],
    [
      "session mismatch",
      page(),
      detail({ url: eventUrl("999") }),
      /event evidence/,
    ],
    [
      "missing event identity",
      page(),
      detail({ url: undefined }),
      /event evidence/,
    ],
    [
      "time mismatch",
      page(),
      detail({ startDate: "2026-12-28T20:00" }),
      /times disagree/,
    ],
    [
      "ambiguous autumn hour",
      page(
        production(
          calendar("2027", "Ottobre", "Domenica 31") + slot("723449", "02:30"),
        ),
      ),
      detail(),
      /ambiguous/,
    ],
    [
      "missing spring hour",
      page(
        production(
          calendar("2027", "Marzo", "Domenica 28") + slot("723449", "02:30"),
        ),
      ),
      detail(),
      /ambiguous/,
    ],
    [
      "invalid date",
      page(production(calendar("2027", "Febbraio", "Domenica 31") + slot())),
      detail(),
      /ambiguous/,
    ],
    ["missing day", page(production(slot())), detail(), /calendar time/],
    [
      "conflicting duplicate",
      page(production(calendar() + slot() + slot("723449", "20:00"))),
      detail(),
      /conflicting native session/,
    ],
    [
      "multiple venue groups",
      page(
        production().replace(
          "</div>\n  </div>",
          "</div><div id='other_ctlLocationSingleEvent'></div></div>",
        ),
      ),
      detail(),
      /multi-venue/,
    ],
    [
      "foreign caller",
      page().replace(
        encodeURIComponent(sourceUrl),
        encodeURIComponent("https://evil.example/venue"),
      ),
      detail(),
      /foreign native link/,
    ],
    [
      "sibling caller",
      page().replace(
        encodeURIComponent(sourceUrl),
        encodeURIComponent(`${origin}/sibling`),
      ),
      detail(),
      /another venue path/,
    ],
    [
      "foreign session",
      page().replace(
        "'/evento.aspx?Id=723449",
        "'https://evil.example/evento.aspx?Id=723449",
      ),
      detail(),
      /foreign native link/,
    ],
    [
      "wrong canonical",
      page().replace(`href="${sourceUrl}"`, `href="${origin}/sibling"`),
      detail(),
      /canonical/,
    ],
    ["empty page", "<html>Empty</html>", detail(), /canonical/],
    ["upcoming only", page(production("")), detail(), /FILM programme/],
  ] as const) {
    test(label, async () => {
      await rejects(
        getLiveTicketMovies(42, mapping, requestFor(body, event)),
        error,
      );
    });
  }
});

test("stops immediately on HTTP 429 without retries or challenge bypass", async () => {
  const calls: string[] = [];
  await rejects(
    getLiveTicketMovies(42, mapping, (url) => {
      calls.push(url);
      return Promise.resolve({
        status: url === sourceUrl ? 200 : 429,
        body: url === sourceUrl ? page() : "Rate limited",
      });
    }),
    /429/,
  );
  expect(calls).toEqual([sourceUrl, eventUrl("723449")]);
});

test("propagates challenges and transport failures without alternative endpoints", async () => {
  for (const status of [202, 403, 503]) {
    let calls = 0;
    await rejects(
      getLiveTicketMovies(42, mapping, () => {
        calls++;
        return Promise.resolve({ status, body: "Challenge" });
      }),
      new RegExp(String(status)),
    );
    expect(calls).toBe(1);
  }
});

test("rejects invalid cinema and mapping inputs before any network call", async () => {
  const request: typeof fetchTextWithBun = () => {
    throw new Error("Must not fetch");
  };
  for (const path of [
    "",
    "/venue",
    "venue/",
    "https://www.liveticket.it/venue",
    "../venue",
    "venue?Id=1",
    "venue#film",
    "a/b/c",
    "a%2fb",
    "a\\b",
    "a".repeat(161),
  ])
    await rejects(
      getLiveTicketMovies(42, path, request),
      /invalid cinema or venue/,
    );
  for (const id of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1])
    await rejects(
      getLiveTicketMovies(id, mapping, request),
      /invalid cinema or venue/,
    );
});
