/* eslint-disable @typescript-eslint/no-non-null-assertion -- Known fixture shapes. */
/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { expect, test } from "bun:test";

import {
  getWelshIndependentMovies,
  parseWelshIndependentXml as parse,
  parseMonmouthCinemaMembership,
} from "@waslaeuftin/cinema-providers/internal/providers/wales/independent";

// Reduced from the first-party shows.xml feeds on 28 December 2026. Mutation
// tests below intentionally corrupt these snapshots; no .amp files are needed.
const sources = {
  "builth-wells": {
    tenant: "wyeside",
    roomId: "907260",
    room: "Wyeside",
    category: "Films",
    layout: "Castle Cinema",
    title: "Avengers: Doomsday (12A)",
    showId: "873691891",
    eventId: "129717776",
    date: "2026-12-29T15:30:00+00:00",
    seats: "/seats",
  },
  cardigan: {
    tenant: "mwldan",
    roomId: "126559829",
    room: "Mwldan 1",
    category: "Cinema 2D / Sinema 2D",
    layout: "Mwldan 1",
    title: "Avengers: Doomsday (12A)",
    showId: "873691274",
    eventId: "129713637",
    date: "2026-12-28T12:45:00+00:00",
    seats: "/seats",
  },
  monmouth: {
    tenant: "monmouth-savoy",
    roomId: "126558861",
    room: "Monmouth Savoy",
    category: "",
    layout: "Unreserved Seating",
    title: "Dune: Part Three",
    showId: "873692608",
    eventId: "129721013",
    date: "2027-01-01T16:15:00+00:00",
    seats: "",
  },
};
type Venue = keyof typeof sources;
const event = (id: Venue, attribute = "") => {
  const s = sources[id];
  return `<event id="${s.eventId}"><date_time_iso>${s.date}</date_time_iso>
    <event_number>${s.eventId}</event_number><venue_layout>${s.layout}</venue_layout>
    <comment><![CDATA[]]></comment><event_attribute>${attribute}</event_attribute>
    <url>https://${s.tenant}.ticketsolve.com/shows/${s.showId}/events/${s.eventId}${s.seats}</url>
    <status>available</status></event>`;
};
const show = (id: Venue, events = event(id)) => {
  const s = sources[id];
  return `<show id="${s.showId}"><name><![CDATA[${s.title}]]></name>
    <description><![CDATA[<p>Source description</p>]]></description>
    <event_category>${s.category}</event_category>
    <url>https://${s.tenant}.ticketsolve.com/shows/${s.showId}/events</url>
    <tags>${id === "cardigan" ? "<tag>audiodescribed</tag><tag>subtitled</tag>" : ""}</tags>
    <events>${events}</events><status>available</status></show>`;
};
const room = (id: Venue, shows = show(id)) => {
  const s = sources[id];
  return `<venue id="${s.roomId}"><name><![CDATA[${s.room}]]></name><shows>${shows}</shows></venue>`;
};
const feed = (id: Venue, shows = show(id)) =>
  `<?xml version="1.0" encoding="UTF-8"?><venues>${room(id, shows)}</venues>`;
const membership = new Set([sources.monmouth.showId]);
const categoryPage = (
  special = false,
) => `<h1>${special ? "Special Cinema Events" : "Cinema"}</h1>
  <div class="post-content"><a href="https://monmouth-savoy.ticketsolve.com/shows/873692608/events">Book Now</a></div>`;

test("all three verified tenants use common XML IDs, exact event URLs and explicit dates", () => {
  for (const id of ["builth-wells", "cardigan", "monmouth"] as const) {
    const result = parse(100, id, feed(id), membership);
    const s = sources[id];
    expect(result.provider).toBe("WelshIndependent");
    expect(result.fetchedCinemaIds).toEqual([100]);
    expect(result.completeCinemaPrograms).toBeUndefined();
    expect(result.movies).toHaveLength(1);
    expect(result.movies[0]!.name).toBe(
      id === "monmouth" ? "Dune: Part Three" : "Avengers: Doomsday",
    );
    expect(result.showings).toHaveLength(1);
    expect(result.showings[0]).toMatchObject({
      cinemaId: 100,
      providerFilmId: `${id}:${s.showId}`,
      providerSessionId: `${id}:${s.eventId}`,
      bookingUrl: `https://${s.tenant}.ticketsolve.com/shows/${s.showId}/events/${s.eventId}${s.seats}`,
    });
    expect(result.showings[0]!.dateTime.toISOString()).toBe(
      new Date(s.date).toISOString(),
    );
  }
});

test("Mwldan deduplicates repeated shows across its three screen blocks", () => {
  const xml = `<venues>${room("cardigan")}${room("cardigan").replace('id="126559829"', 'id="126559830"').replace("<![CDATA[Mwldan 1]]>", "<![CDATA[Mwldan 2]]>")}</venues>`;
  const result = parse(1, "cardigan", xml);
  expect(result.movies).toHaveLength(1);
  expect(result.showings).toHaveLength(1);
});

test("only verified venue IDs/names and event layouts are imported", () => {
  const unknownRoom = room("cardigan")
    .replace('id="126559829"', 'id="126559989"')
    .replace(
      "<![CDATA[Mwldan 1]]>",
      "<![CDATA[Castell Aberteifi | Cardigan Castle]]>",
    );
  expect(
    parse(1, "cardigan", `<venues>${unknownRoom}${room("cardigan")}</venues>`)
      .showings,
  ).toHaveLength(1);
  expect(() => parse(1, "cardigan", `<venues>${unknownRoom}</venues>`)).toThrow(
    "no verified",
  );
  expect(() =>
    parse(
      1,
      "cardigan",
      feed("cardigan").replace(
        "<![CDATA[Mwldan 1]]>",
        "<![CDATA[The Cellar]]>",
      ),
    ),
  ).toThrow("venue ID/name");
  expect(() =>
    parse(
      1,
      "cardigan",
      feed("cardigan").replace(
        "<venue_layout>Mwldan 1",
        "<venue_layout>The Cellar",
      ),
    ),
  ).toThrow("no verified");
});

test("cinema and film-society categories include films but exclude live broadcasts/workshops", () => {
  for (const category of [
    "Live Hirings / Hurwyr Byw",
    "Live Broadcast Events / Achlysuron Darlledu Byw",
    "",
    "Live TM / TM Byw",
  ])
    expect(() =>
      parse(
        1,
        "cardigan",
        feed("cardigan").replace("Cinema 2D / Sinema 2D", category),
      ),
    ).toThrow("no verified");
  expect(
    parse(
      1,
      "cardigan",
      feed("cardigan").replace("Cinema 2D / Sinema 2D", "TMFS / CFFTM"),
    ).showings,
  ).toHaveLength(1);
  for (const category of ["Satellite Live", "Live Events", "Workshop"])
    expect(() =>
      parse(
        1,
        "builth-wells",
        feed("builth-wells").replace(
          "<event_category>Films",
          `<event_category>${category}`,
        ),
      ),
    ).toThrow("no verified");
});

test("Monmouth blank categories require first-party cinema-page ID membership", () => {
  expect(() => parse(1, "monmouth", feed("monmouth"))).toThrow(
    "verified cinema membership",
  );
  expect(() =>
    parse(1, "monmouth", feed("monmouth"), new Set(["873693326"])),
  ).toThrow("no verified");
  expect(() =>
    parse(
      1,
      "monmouth",
      feed("monmouth").replace(
        "<event_category></event_category>",
        "<event_category>Live Music</event_category>",
      ),
      membership,
    ),
  ).toThrow("no verified");
  const ids = parseMonmouthCinemaMembership(categoryPage(), "Cinema");
  expect([...ids]).toEqual(["873692608"]);
  expect(parse(1, "monmouth", feed("monmouth"), ids).showings).toHaveLength(1);
});

test("Monmouth ignores navigation links and rejects wrong/empty category pages or spoofed booking hosts", () => {
  const html = `<a href="https://monmouth-savoy.ticketsolve.com/shows/873693326/events">Live</a>${categoryPage()}`;
  expect([...parseMonmouthCinemaMembership(html, "Cinema")]).toEqual([
    "873692608",
  ]);
  for (const html of [
    "<h1>Live</h1>",
    categoryPage().replace("873692608/events", "events"),
    categoryPage().replace(
      "ticketsolve.com/shows",
      "ticketsolve.com.evil.test/shows",
    ),
  ])
    expect(() => parseMonmouthCinemaMembership(html, "Cinema")).toThrow();
});

test("cancelled, disabled, unknown, and missing statuses cannot become cinema inventory", () => {
  for (const status of ["cancelled", "disabled", "unavailable", "unknown"])
    expect(() =>
      parse(
        1,
        "builth-wells",
        feed("builth-wells").replace(
          "<status>available</status>",
          `<status>${status}</status>`,
        ),
      ),
    ).toThrow("no verified");
  expect(() =>
    parse(
      1,
      "builth-wells",
      feed("builth-wells").replaceAll("<status>available</status>", ""),
    ),
  ).toThrow("status");
  const sold = parse(
    1,
    "builth-wells",
    feed("builth-wells").replaceAll(
      "<status>available</status>",
      "<status>sold out</status>",
    ),
  );
  expect(sold.showings[0]!.showingAdditionalData).toEqual(["Sold out"]);
});

test("show-level status is checked independently of event status", () => {
  for (const status of ["cancelled", "disabled", "unknown"])
    expect(() =>
      parse(
        1,
        "cardigan",
        feed("cardigan").replace(
          "</events><status>available</status>",
          `</events><status>${status}</status>`,
        ),
      ),
    ).toThrow("no verified");
});

test("distinct native sessions at the same time survive; cache comments are valid XML", () => {
  const events =
    event("cardigan") + event("cardigan").replaceAll("129713637", "129713648");
  const result = parse(
    1,
    "cardigan",
    `${feed("cardigan", show("cardigan", events))}\n<!-- __CACHE__ -->`,
  );
  expect(result.showings).toHaveLength(2);
  expect(
    new Set(result.showings.map((showing) => showing.providerSessionId)).size,
  ).toBe(2);
});

test("native IDs, event number and every selected show/event URL must agree", () => {
  const xml = feed("builth-wells");
  for (const bad of [
    xml.replace('event id="129717776"', 'event id="0"'),
    xml.replace('show id="873691891"', 'show id="bad"'),
    xml.replace("<event_number>129717776", "<event_number>129717777"),
    xml.replace("/events/129717776/seats", "/events/129717777/seats"),
    xml.replace(
      "/shows/873691891/events</url>",
      "/shows/873691892/events</url>",
    ),
    xml.replaceAll("wyeside.ticketsolve.com", "mwldan.ticketsolve.com"),
    xml.replaceAll(
      "wyeside.ticketsolve.com",
      "wyeside.ticketsolve.com.evil.test",
    ),
    xml.replaceAll("https:", "http:"),
    xml.replace(
      "/events/129717776/seats",
      "/events/129717776/seats?redirect=evil",
    ),
  ])
    expect(() => parse(1, "builth-wells", bad)).toThrow();
});

test("explicit summer and both autumn-hour offsets map to correct London instants", () => {
  for (const [date, expected] of [
    ["2027-06-29T19:15:00+01:00", "2027-06-29T18:15:00.000Z"],
    ["2027-10-31T01:15:00+01:00", "2027-10-31T00:15:00.000Z"],
    ["2027-10-31T01:15:00+00:00", "2027-10-31T01:15:00.000Z"],
    ["2027-01-01T19:15:00Z", "2027-01-01T19:15:00.000Z"],
  ]) {
    const result = parse(
      1,
      "builth-wells",
      feed("builth-wells").replace(sources["builth-wells"].date, date!),
    );
    expect(result.showings[0]!.dateTime.toISOString()).toBe(expected!);
  }
});

test("missing offsets, invalid calendars, spring gaps and wrong London offsets reject", () => {
  for (const date of [
    "2027-01-01T19:15:00",
    "2027-02-30T19:15:00+00:00",
    "2027-03-28T01:15:00+00:00",
    "2027-06-29T19:15:00+00:00",
    "2027-01-01T19:15:00+01:00",
  ])
    expect(() =>
      parse(
        1,
        "builth-wells",
        feed("builth-wells").replace(sources["builth-wells"].date, date),
      ),
    ).toThrow();
});

test("session-only accessibility labels do not leak from show-wide screening tags", () => {
  const ordinary = parse(1, "cardigan", feed("cardigan"));
  expect(ordinary.showings[0]!.showingAdditionalData).toEqual([
    "Audio description available",
  ]);
  const subtitled = parse(
    1,
    "cardigan",
    feed("cardigan", show("cardigan", event("cardigan", "subtitled"))),
  );
  expect(subtitled.showings[0]!.showingAdditionalData).toEqual([
    "Audio description available",
    "subtitled",
  ]);
  for (const attribute of ["relaxed", "baby", "Tea &amp; Biscuit Matinee"])
    expect(
      parse(
        1,
        "cardigan",
        feed("cardigan", show("cardigan", event("cardigan", attribute))),
      ).showings[0]!.showingAdditionalData,
    ).toContain(attribute.replace("&amp;", "&"));
  const relaxed = parse(
    1,
    "builth-wells",
    feed("builth-wells").replace(
      "Avengers: Doomsday (12A)",
      "Hexed (PG) - Relaxed Screening",
    ),
  );
  expect(relaxed.movies[0]!.name).toBe("Hexed");
  expect(relaxed.showings[0]!.showingAdditionalData).toEqual([
    "Relaxed Screening",
  ]);
});

test("duplicate sessions collapse, but changed times, layout, status or film IDs conflict", () => {
  expect(
    parse(
      1,
      "cardigan",
      feed("cardigan", show("cardigan", event("cardigan") + event("cardigan"))),
    ).showings,
  ).toHaveLength(1);
  for (const changed of [
    event("cardigan").replace("12:45:00", "13:45:00"),
    event("cardigan").replace(
      "<venue_layout>Mwldan 1",
      "<venue_layout>Mwldan 2",
    ),
    event("cardigan").replace("<status>available", "<status>sold out"),
  ])
    expect(() =>
      parse(
        1,
        "cardigan",
        feed("cardigan", show("cardigan", event("cardigan") + changed)),
      ),
    ).toThrow("conflicting session");
  const otherFilm = show("cardigan").replaceAll("873691274", "873691275");
  expect(() =>
    parse(1, "cardigan", feed("cardigan", show("cardigan") + otherFilm)),
  ).toThrow("conflicting session");
  expect(() =>
    parse(
      1,
      "cardigan",
      feed(
        "cardigan",
        show("cardigan") +
          show("cardigan").replace("Avengers: Doomsday", "Different Film"),
      ),
    ),
  ).toThrow("conflicting show");
});

test("HTML, truncated XML, entity definitions, empty feeds and duplicate required fields fail closed", () => {
  for (const xml of [
    "<html>Access denied</html>",
    feed("cardigan").slice(0, -9),
    "<venues></venues>",
    `<!DOCTYPE venues [<!ENTITY x SYSTEM 'file:///etc/passwd'>]>${feed("cardigan")}`,
    feed("cardigan").replace(
      "<event_number>",
      "<event_number>129713637</event_number><event_number>",
    ),
  ])
    expect(() => parse(1, "cardigan", xml)).toThrow();
});

test("fetcher uses allowlisted XML URLs, fails HTTP errors and never follows redirects", async () => {
  for (const id of ["builth-wells", "cardigan"] as const) {
    const calls: string[] = [];
    const result = await getWelshIndependentMovies(1, id, (url, init) => {
      calls.push(url);
      expect(init?.redirect).toBe("error");
      expect(init?.headers).toEqual({ Accept: "application/xml" });
      return Promise.resolve({
        status: 200,
        text: () => Promise.resolve(feed(id)),
      });
    });
    expect(calls).toEqual([
      `https://${sources[id].tenant}.ticketsolve.com/shows.xml`,
    ]);
    expect(result.showings).toHaveLength(1);
    await expect(
      getWelshIndependentMovies(1, id, () =>
        Promise.resolve({ status: 403, text: () => Promise.resolve("Denied") }),
      ),
    ).rejects.toThrow("HTTP 403");
  }
});

test("Monmouth fetches cinema membership but all performance data comes from XML", async () => {
  const calls: string[] = [];
  const request = (url: string) => {
    calls.push(url);
    const body = url.endsWith("shows.xml")
      ? feed("monmouth")
      : categoryPage(url.includes("special-cinema"));
    return Promise.resolve({ status: 200, text: () => Promise.resolve(body) });
  };
  const result = await getWelshIndependentMovies(1, "monmouth", request);
  expect(calls).toHaveLength(3);
  expect(result.showings[0]!.providerSessionId).toBe("monmouth:129721013");
  await expect(
    getWelshIndependentMovies(1, "monmouth", (url) =>
      url.endsWith("shows.xml")
        ? request(url)
        : Promise.resolve({ status: 202, text: () => Promise.resolve("") }),
    ),
  ).rejects.toThrow("HTTP 202");
});

test("unknown venues, Palace and invalid cinema IDs are rejected before requests", async () => {
  let calls = 0;
  const request = () => {
    calls++;
    return Promise.resolve({ status: 200, text: () => Promise.resolve("") });
  };
  for (const id of ["unknown", "haverfordwest", "toString", "__proto__"])
    await expect(getWelshIndependentMovies(1, id, request)).rejects.toThrow(
      "unknown venue",
    );
  for (const id of [0, -1, 1.5, NaN])
    await expect(
      getWelshIndependentMovies(id, "cardigan", request),
    ).rejects.toThrow("cinema ID");
  expect(calls).toBe(0);
});
