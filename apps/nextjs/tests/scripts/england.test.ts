import { describe, expect, spyOn, test } from "bun:test";

import type { EnglandCandidate } from "../../scripts/england-discovery";
import type { ExistingEnglandCinema } from "../../scripts/england-onboarding";
import { parseEnglandArgs } from "../../scripts/england";
import {
  englandProviderFields,
  englandVenues,
  parseVueDirectory,
  parseWebediaDirectory,
  verifyEnglandDirectory,
} from "../../scripts/england-directory";
import {
  candidateVenue,
  discoverEngland,
  parsePicturehouseDirectory,
  parseTheLightSites,
  parseWebediaTheaters,
  resolveCandidateLocation,
  supplementCandidateCoordinates,
} from "../../scripts/england-discovery";
import { englandLocationEvidence } from "../../scripts/england-location-evidence";
import {
  assertEnglandReview,
  assertLocalEnglandDatabase,
  englandReview,
  planEnglandVenue,
  selectEnglandVenues,
} from "../../scripts/england-onboarding";

const nativeFields = [
  ...Object.values(englandProviderFields),
  "yorckCinemaId",
  "cinetixxCinemaId",
  "cineprogBaseUrl",
  "uciCinemaId",
  "dieselKinoSlug",
  "starMovieSlug",
  "megaplexSlug",
];

test("Welsh venues require explicit selection and cannot be mixed into an English review", () => {
  const venues = selectEnglandVenues(undefined, undefined, true);
  expect(venues.every((venue) => venue.nation === "Wales")).toBe(true);
  expect(selectEnglandVenues("OdeonUK", "760", true)[0]?.name).toBe(
    "ODEON Llanelli",
  );
  expect(() => selectEnglandVenues("OdeonUK", "760")).toThrow();
  const mixed = [...englandVenues, ...venues];
  expect(() => englandReview(mixed, mixed)).toThrow();
  expect(() => parseEnglandArgs(["--wales", "--discover"])).toThrow();
});

describe("English allowlist and idempotent onboarding planner", () => {
  test("includes all five providers with strings, addresses and venue geotags", () => {
    expect(new Set(englandVenues.map((venue) => venue.provider)).size).toBe(5);
    expect(selectEnglandVenues("Picturehouse", "002")[0]?.nativeId).toBe("002");
    for (const venue of englandVenues) {
      expect(venue.nation).toBe("England");
      expect(venue.address).toContain("England");
      expect(venue.postcode.length).toBeGreaterThan(5);
      expect(Number.isFinite(venue.latitude)).toBe(true);
      expect(Number.isFinite(venue.longitude)).toBe(true);
      expect(planEnglandVenue(venue, [], [], nativeFields).action).toBe(
        "create",
      );
    }
  });

  test.each([...englandVenues])(
    "$provider exact repeated registration is unchanged",
    (venue) => {
      const city = { id: 9, ...venue.city };
      const cinema: ExistingEnglandCinema = {
        id: 7,
        cityId: city.id,
        name: venue.name,
        slug: venue.slug,
        country: venue.country,
        latitude: venue.latitude,
        longitude: venue.longitude,
        [englandProviderFields[venue.provider]]: venue.nativeId,
      };
      const plan = (rows = [cinema]) =>
        planEnglandVenue(venue, [city], rows, nativeFields);
      expect(plan().action).toBe("unchanged");
      expect(plan().existing?.id).toBe(cinema.id);
      expect(() => plan([cinema, { ...cinema, id: 8 }])).toThrow(
        "Conflicting cinema",
      );
      expect(() =>
        plan([{ ...cinema, [englandProviderFields[venue.provider]]: null }]),
      ).toThrow("Conflicting cinema");
      expect(() => plan([{ ...cinema, country: "GERMANY" }])).toThrow(
        "Conflicting cinema",
      );
      expect(() => plan([{ ...cinema, cityId: 10 }])).toThrow(
        "Conflicting cinema",
      );
      expect(() => plan([{ ...cinema, latitude: 0 }])).toThrow(
        "Conflicting cinema",
      );
      expect(() => plan([{ ...cinema, yorckCinemaId: "other" }])).toThrow(
        "Conflicting cinema",
      );
      expect(() => plan([{ ...cinema, kinoHeldCinemasMetadataId: 1 }])).toThrow(
        "Conflicting cinema",
      );
      expect(() =>
        planEnglandVenue(
          venue,
          [{ ...city, country: "AUSTRIA" }],
          [],
          nativeFields,
        ),
      ).toThrow("conflicting city");
      expect(() =>
        planEnglandVenue(venue, [city, { ...city, id: 10 }], [], nativeFields),
      ).toThrow("city");
    },
  );

  test("non-English UK/Ireland candidates cannot qualify via currency or mutable review", () => {
    const approved = englandVenues[0];
    if (!approved) throw new Error("Missing fixture");
    for (const city of ["Edinburgh", "Cardiff", "Belfast", "Dublin"]) {
      expect(() =>
        englandReview([
          { ...approved, city: { ...approved.city, name: city } },
        ]),
      ).toThrow("English allowlist");
    }
    expect(() => selectEnglandVenues("MyVue", "unknown")).toThrow(
      "No approved",
    );
    expect(() => selectEnglandVenues("MyVue", "GBP")).toThrow("No approved");
    expect(() => selectEnglandVenues("Unknown")).toThrow("Unknown England");
    expect(() => selectEnglandVenues(undefined, "002")).toThrow("requires");
    const review = englandReview([approved]);
    expect(() =>
      assertEnglandReview([approved], JSON.parse(JSON.stringify(review))),
    ).not.toThrow();
    expect(() =>
      assertEnglandReview([approved], { ...review, version: 2 }),
    ).toThrow("Review differs");
    expect(() => assertEnglandReview(englandVenues, review)).toThrow(
      "Review differs",
    );
  });
});

describe("real directory response shapes (minimal public-data fixtures)", () => {
  test("Vue grouped result and string IDs; GBP Scotland is not auto-approved", () => {
    const rows = parseVueDirectory({
      result: [
        {
          alpha: "E",
          cinemas: [
            {
              cinemaId: "10030",
              whatsOnUrl:
                "https://www.myvue.com/cinema/leicester-square/whats-on",
              venueCurrency: "GBP",
            },
            {
              cinemaId: "10001",
              whatsOnUrl: "https://www.myvue.com/cinema/edinburgh/whats-on",
              venueCurrency: "GBP",
            },
          ],
        },
      ],
    });
    expect(rows).toHaveLength(2);
    expect(selectEnglandVenues("MyVue").map((venue) => venue.nativeId)).toEqual(
      ["10051", "10030"],
    );
    expect(() => parseVueDirectory({ cinemas: [] })).toThrow();
    expect(() =>
      parseVueDirectory({ result: [{ cinemas: [{ cinemaId: 10030 }] }] }),
    ).toThrow();
  });

  test("Webedia reads only own directory childPages and skips unlinked announcements", () => {
    const rows = parseWebediaDirectory({
      result: {
        data: {
          page: {
            childPages: [
              {
                slug: "venues-list/g02am-everyman-cambridge",
                relatedEntity: { __typename: "Theater", id: "G02AM" },
              },
              {
                slug: "venues-list/g018l-everyman-edinburgh",
                relatedEntity: { __typename: "Theater", id: "G018L" },
              },
              { slug: "venues-list/announced", relatedEntity: null },
            ],
          },
          menu: { childPages: [{ relatedEntity: { id: "wrong" } }] },
        },
      },
    });
    expect(rows.map((row) => row.nativeId)).toEqual(["G02AM", "G018L"]);
    expect(() => parseWebediaDirectory({})).toThrow();
  });

  test.each([...englandVenues])(
    "$provider checks source identities and address/coordinate evidence",
    async (venue) => {
      const fixture = async (url: string) => {
        if (url.includes("/api/microservice/"))
          return JSON.stringify({
            result: [
              {
                cinemas: [{ cinemaId: venue.nativeId, whatsOnUrl: venue.url }],
              },
            ],
          });
        if (url.includes("/page-data/"))
          return JSON.stringify({
            result: {
              data: {
                page: {
                  childPages: [
                    {
                      slug: new URL(venue.url).pathname.replace(/^\/|\/$/g, ""),
                      relatedEntity: {
                        __typename: "Theater",
                        id: venue.nativeId,
                      },
                    },
                  ],
                },
              },
            },
          });
        if (url === venue.coordinateSource && url.includes("openstreetmap"))
          return JSON.stringify({
            elements: [
              {
                lat: venue.latitude,
                lon: venue.longitude,
                tags: { "addr:postcode": venue.postcode, amenity: "cinema" },
              },
            ],
          });
        return `CINEMA_ID = '${venue.nativeId}'; ${venue.postcode} ${venue.latitude} ${venue.longitude}`;
      };
      await expect(
        verifyEnglandDirectory(venue, fixture),
      ).resolves.toBeUndefined();
      await expect(
        verifyEnglandDirectory(venue, async () => "<html>challenge</html>"),
      ).rejects.toThrow();
      await expect(
        verifyEnglandDirectory(venue, async (url) =>
          (await fixture(url)).replaceAll(venue.postcode, "CHANGED"),
        ),
      ).rejects.toThrow();
      await expect(
        verifyEnglandDirectory(venue, async (url) =>
          (await fixture(url)).replaceAll(String(venue.latitude), "0.0"),
        ),
      ).rejects.toThrow();
    },
  );
});

describe("full-discovery candidate review outside pilots", () => {
  const bath: EnglandCandidate = {
    provider: "Everyman",
    nativeId: "G01VT",
    name: "Everyman Bath",
    url: "https://www.everymancinema.com/venues-list/g01vt-everyman-bath/",
    directoryUrl: "https://www.everymancinema.com/venues-list/",
    address: "6-8 Dorchester St, Bath, BA1 1SS",
    postcode: "BA1 1SS",
    locality: "Bath",
    latitude: 51.3783,
    longitude: -2.3584,
    nation: "England",
    locationSource: "https://api.postcodes.io/postcodes/BA1%201SS",
    reviewed: false,
  };
  test("an English non-pilot produces a separately reviewable registration plan", () => {
    const venue = candidateVenue(bath);
    expect(venue.nativeId).toBe("G01VT");
    expect(venue.city).toEqual({
      name: "Bath",
      slug: "bath",
      country: "UNITED_KINGDOM",
      latitude: null,
      longitude: null,
    });
    expect(() => englandReview([venue])).toThrow("allowlist");
    const review = englandReview([venue], [venue]);
    expect(() => assertEnglandReview([venue], review, [venue])).not.toThrow();
    expect(planEnglandVenue(venue, [], [], nativeFields, [venue]).action).toBe(
      "create",
    );
    expect(() =>
      assertEnglandReview([{ ...venue, latitude: 0 }], review, [venue]),
    ).toThrow();
  });
  test.each(["Scotland", "Wales", "Ireland", "Northern Ireland", "Unverified"])(
    "country %s cannot become a reviewed candidate",
    (nation) => {
      expect(() => candidateVenue({ ...bath, nation })).toThrow(
        "verified English",
      );
    },
  );
  test("missing cinema pin or postcode never falls back to city/postcode centroid", () => {
    expect(() => candidateVenue({ ...bath, latitude: null })).toThrow();
    expect(() => candidateVenue({ ...bath, postcode: "" })).toThrow();
    expect(() =>
      candidateVenue({ ...bath, error: "Ambiguous source" }),
    ).toThrow();
  });
  test("Picturehouse IDs preserve zeros; Light explicit host slugs are read without eval", () => {
    expect(
      parsePicturehouseDirectory({
        status: "success",
        cinema_list: [
          {
            cinema_id: "003",
            slug: "little-theatre-cinema",
            name: "Little Theatre Cinema",
            address1: "St Michaels Place",
            address2: "Bath",
            city: "BA1 1SF",
            latitude: "51.381",
            longitude: "-2.3617",
          },
        ],
      })[0]?.cinema_id,
    ).toBe("003");
    expect(
      parseTheLightSites(
        'var __sites = [{"id":1,"title":"New Brighton","url":"https://newbrighton.thelight.co.uk"}];',
      )[0]?.url,
    ).toBe("https://newbrighton.thelight.co.uk");
    expect(() => parseTheLightSites("var __sites = eval('bad');")).toThrow();
    expect(() =>
      parsePicturehouseDirectory({ status: "failure", cinema_list: [] }),
    ).toThrow();
  });
  test("Webedia ItemList supplies physical address and cinema map pin", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({ "@type": "ItemList", itemListElement: [{ item: { name: "Bath", url: "https://www.everymancinema.com/theaters/g01vt-everyman-bath", address: { streetAddress: "6-8 Dorchester St", addressLocality: "Bath", postalCode: "BA1 1SS" }, geo: { latitude: 51.3783, longitude: -2.3584 } } }] })}</script>`;
    expect(parseWebediaTheaters(html)[0]?.geo.latitude).toBe(51.3783);
    expect(() => parseWebediaTheaters("<html>challenge</html>")).toThrow();
  });
  test("explicit OSM cinema supplement requires matching operator/postcode and England", async () => {
    const osm = {
      elements: [
        {
          lat: 51.3783,
          lon: -2.3584,
          tags: {
            name: "Everyman Bath",
            amenity: "cinema",
            "addr:postcode": "BA1 1SS",
          },
        },
      ],
    };
    const getText = async (url: string) =>
      JSON.stringify(
        url.includes("openstreetmap")
          ? osm
          : { result: { country: "England" } },
      );
    const supplemented = await supplementCandidateCoordinates(
      { ...bath, latitude: null, longitude: null },
      "123",
      getText,
    );
    expect(supplemented.latitude).toBe(51.3783);
    expect(supplemented.coordinateSource).toContain("/node/123.json");
    await expect(
      supplementCandidateCoordinates(
        { ...bath, postcode: "CB1 7DY" },
        "123",
        getText,
      ),
    ).rejects.toThrow("unambiguous");
    await expect(
      supplementCandidateCoordinates(bath, "123", async (url) =>
        JSON.stringify(
          url.includes("openstreetmap")
            ? osm
            : { result: { country: "Scotland" } },
        ),
      ),
    ).rejects.toThrow("not verified English");
    await expect(
      supplementCandidateCoordinates(bath, "../../bad", getText),
    ).rejects.toThrow("numeric");
  });
});

describe("researched location evidence (not an activation allowlist)", () => {
  function fixture(row: (typeof englandLocationEvidence)[number]) {
    const entry: EnglandCandidate = {
      provider: row.provider,
      nativeId: row.nativeId,
      name:
        "locality" in row ? `The Light ${row.locality}` : "Unreviewed cinema",
      url: `${new URL(row.addressSource).origin}${row.path}`,
      directoryUrl: "https://example.invalid/directory",
      address: row.originalAddress,
      postcode: "locality" in row ? row.postcode : "",
      locality:
        "locality" in row
          ? row.locality
          : row.provider === "Picturehouse"
            ? "London"
            : "Town",
      latitude: null,
      longitude: null,
      nation: "Unverified",
      locationSource: null,
      reviewed: false,
    };
    if (row.provider === "MyVue")
      entry.url = `https://www.myvue.com${row.path}`;
    const pin = "pin" in row ? row.pin : undefined;
    const snapshot =
      pin && "geometry" in pin
        ? (JSON.parse(pin.geometry) as [number, number, number][])
        : undefined;
    const object = {
      type: pin ? "way" : "node",
      id: Number(pin?.way ?? row.osmNode),
      lat: "coordinates" in row ? row.coordinates[0] : 51.5,
      lon: "coordinates" in row ? row.coordinates[1] : -0.2,
      tags: {
        ...("venueBuilding" in row ? {} : { amenity: "cinema" }),
        ...row.osmTags,
      },
      nodes: snapshot?.map(([id]) => id) ?? (pin ? [1, 2, 3, 4, 1] : undefined),
    };
    // OSM full.json returns each node once, even though a closed way references
    // its first node again at the end of the ordered geometry snapshot.
    const geometry =
      snapshot
        ?.slice(0, -1)
        .map(([id, lat, lon]) => ({ type: "node", id, lat, lon })) ??
      (pin
        ? [
            { type: "node", id: 1, lat: 54.339, lon: -1.432 },
            { type: "node", id: 2, lat: 54.3393, lon: -1.432 },
            { type: "node", id: 3, lat: 54.3393, lon: -1.431 },
            { type: "node", id: 4, lat: 54.339, lon: -1.431 },
          ]
        : []);
    const html =
      row.provider === "TheLight"
        ? `<p class="address">${row.originalAddress}</p>${"venueBuilding" in row ? row.venueBuilding : ""}`
        : `<div class="cinemaAdrass"><div>${row.sourceText.join("</div><div>")}</div></div>`;
    const country =
      "terminated" in row
        ? {
            data: {
              attributes: {
                pcds: row.postcode,
                ctry: "E92000001",
                ctry_name: "England",
                doterm: row.terminated,
              },
            },
          }
        : { result: { country: "England", postcode: row.postcode } };
    const getText = async (url: string) =>
      url === row.addressSource
        ? html
        : JSON.stringify(
            url.includes("openstreetmap.org")
              ? { elements: [object, ...geometry] }
              : country,
          );
    return { entry, getText, object, geometry, html, country };
  }

  test.each([...englandLocationEvidence])(
    "$provider $nativeId resolves without becoming reviewed",
    async (row) => {
      const { entry, getText } = fixture(row);
      const resolved = await resolveCandidateLocation(entry, getText);
      expect(resolved.nation).toBe("England");
      expect(resolved.postcode).toBe(row.postcode);
      expect(resolved.reviewed).toBe(false);
      expect(resolved.evidenceSources?.length).toBeGreaterThanOrEqual(3);
      expect(resolved.coordinateSource).not.toContain("postcodes");
      const venue = candidateVenue(resolved);
      expect(venue.city.latitude).toBeNull();
      expect(venue.city.longitude).toBeNull();
      expect(() => englandReview([venue])).toThrow("allowlist");
      if ("terminated" in row) {
        expect(resolved.locationSource).toContain("findthatpostcode");
        expect(resolved.locationNotes).toContain(row.terminated);
      }
      // The source object isn't mutated, including failed attempts.
      expect(entry.latitude).toBeNull();
      expect(entry.nation).toBe("Unverified");
    },
  );

  test.each(englandLocationEvidence.filter((row) => "locality" in row))(
    "The Light $nativeId rejects identity, official-address, object, geometry and country drift",
    async (row) => {
      const { entry, getText, object, geometry, html } = fixture(row);
      for (const changed of [
        { url: entry.url.replace(row.nativeId, "another") },
        { url: `${entry.url}?changed=1` },
        { address: `${entry.address} annex` },
        { postcode: "CB1 7DY" },
        { locality: "Another town" },
        { name: "Another operator" },
        { error: "Directory unavailable" },
      ])
        await expect(
          resolveCandidateLocation({ ...entry, ...changed }, getText),
        ).rejects.toThrow("identity/directory");
      for (const nation of [
        "Wales",
        "Scotland",
        "Ireland",
        "Northern Ireland",
      ]) {
        const foreign = { ...entry, nation };
        expect(
          await resolveCandidateLocation(foreign, async () => {
            throw new Error("must not fetch");
          }),
        ).toBe(foreign);
        expect(() => candidateVenue(foreign)).toThrow();
      }
      for (const changedHtml of [
        "Challenge page",
        html.replace(row.postcode, "CB1 7DY"),
        html.replace('class="address"', 'class="footer"'),
        `<p class="address">Another address</p>${html}`,
        ...("venueBuilding" in row
          ? [html.replace(row.venueBuilding, "former cinema")]
          : []),
      ])
        await expect(
          resolveCandidateLocation(entry, async (url) =>
            url === row.addressSource ? changedHtml : getText(url),
          ),
        ).rejects.toThrow("First-party");
      const changedObjects = [
        { ...object, id: object.id + 1 },
        { ...object, type: object.type === "way" ? "node" : "way" },
        { ...object, tags: { ...object.tags, amenity: "parking" } },
        ...Object.keys(row.osmTags).flatMap((key) => [
          { ...object, tags: { ...object.tags, [key]: "changed" } },
          {
            ...object,
            tags: Object.fromEntries(
              Object.entries(object.tags).filter(([tag]) => tag !== key),
            ),
          },
        ]),
      ];
      for (const changed of changedObjects)
        await expect(
          resolveCandidateLocation(entry, async (url) =>
            url.includes("openstreetmap.org")
              ? JSON.stringify({ elements: [changed, ...geometry] })
              : getText(url),
          ),
        ).rejects.toThrow("Independent cinema");
      const invalidGeometry =
        object.type === "way"
          ? [
              { elements: [object] },
              { elements: [{ ...object, nodes: undefined }, ...geometry] },
              {
                elements: [
                  { ...object, nodes: object.nodes?.slice(0, -1) },
                  ...geometry,
                ],
              },
              {
                elements: [
                  { ...object, nodes: [...(object.nodes ?? [])].reverse() },
                  ...geometry,
                ],
              },
              { elements: [object, ...geometry.slice(1)] },
              {
                elements: [
                  object,
                  ...geometry.map((node) => ({
                    ...node,
                    lat: node.lat + 0.000001,
                  })),
                ],
              },
            ]
          : [
              { elements: [{ ...object, lat: undefined }] },
              { elements: [{ ...object, lon: undefined }] },
              { elements: [{ ...object, lat: object.lat + 0.000001 }] },
              { elements: [{ ...object, lon: object.lon + 0.000001 }] },
            ];
      for (const changed of [{ elements: [] }, ...invalidGeometry])
        await expect(
          resolveCandidateLocation(entry, async (url) =>
            url.includes("openstreetmap.org")
              ? JSON.stringify(changed)
              : getText(url),
          ),
        ).rejects.toThrow();
      for (const result of [
        null,
        { country: "Wales", postcode: row.postcode },
        { country: "England", postcode: "CB1 7DY" },
        { country: "England" },
      ])
        await expect(
          resolveCandidateLocation(entry, async (url) =>
            url.includes("postcodes.io")
              ? JSON.stringify({ result })
              : getText(url),
          ),
        ).rejects.toThrow();
      await expect(
        resolveCandidateLocation(entry, async () => {
          throw new Error("unavailable");
        }),
      ).rejects.toThrow("unavailable");
    },
  );

  test.each(englandLocationEvidence.filter((row) => "locality" in row))(
    "The Light $nativeId discovery fails closed without a usable stale pin",
    async (row) => {
      const { getText, object } = fixture(row);
      let failure = "none";
      const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
        Object.assign(
          async (input: Parameters<typeof fetch>[0]) => {
            const url = String(input);
            if (url === "https://cambridge.thelight.co.uk/cinema/guide")
              return new Response(
                `var __sites = ${JSON.stringify([{ title: failure === "identity" ? "Another town" : row.locality, url: `https://${row.nativeId}.thelight.co.uk` }])};`,
              );
            if (url === "https://api.postcodes.io/postcodes")
              return Response.json({
                result: [
                  { query: row.postcode, result: { country: "England" } },
                ],
              });
            if (url === `https://${row.nativeId}.thelight.co.uk/cinema/guide`)
              return new Response(
                `<p class="address">${row.originalAddress}</p>`,
              );
            if (failure === "address" && url === row.addressSource)
              return new Response("Missing venue address");
            if (failure === "geometry" && url.includes("openstreetmap.org"))
              return Response.json({
                elements: [{ ...object, lat: object.lat + 1 }],
              });
            if (failure === "country" && url.includes("postcodes.io"))
              return Response.json({ result: null });
            if (failure === "unavailable" && url.includes("openstreetmap.org"))
              return new Response("Unavailable", { status: 503 });
            return new Response(await getText(url));
          },
          { preconnect: fetch.preconnect },
        ),
      );
      try {
        const valid = (await discoverEngland("TheLight", row.nativeId))
          .candidates[0];
        if (!valid) throw new Error("Missing valid fixture");
        expect(() => candidateVenue(valid)).not.toThrow();
        for (failure of [
          "identity",
          "address",
          "geometry",
          "country",
          "unavailable",
        ]) {
          const result = await discoverEngland("TheLight", row.nativeId);
          const entry = result.candidates[0];
          if (!entry) throw new Error("Missing failed fixture");
          expect(entry.nation).toBe("Unverified");
          expect(entry.locationSource).toBeNull();
          expect(entry.latitude).toBeNull();
          expect(entry.longitude).toBeNull();
          expect(entry.error).toBeTruthy();
          expect(entry.reviewed).toBe(false);
          expect(() => candidateVenue(entry)).toThrow();
        }
      } finally {
        fetchMock.mockRestore();
      }
    },
  );

  test("all 27 identities are explicit, unique and outside the six pilots", () => {
    expect(englandLocationEvidence).toHaveLength(27);
    expect(
      new Set(
        englandLocationEvidence.map((row) => `${row.provider}:${row.nativeId}`),
      ).size,
    ).toBe(27);
    for (const row of englandLocationEvidence)
      expect(
        englandVenues.some(
          (venue) =>
            venue.provider === row.provider && venue.nativeId === row.nativeId,
        ),
      ).toBe(false);
    expect(englandVenues).toHaveLength(6);
  });

  test("ID alone cannot override a changed URL, address, source error or foreign exclusion", async () => {
    const row = englandLocationEvidence[0];
    const { entry, getText } = fixture(row);
    for (const changed of [
      { url: entry.url.replace("bury-the-rock", "dublin") },
      { url: entry.url.replace("www.myvue.com", "attacker.invalid") },
      { address: "Another cinema, BL9 0JX" },
      { error: "Ambiguous directory" },
    ])
      await expect(
        resolveCandidateLocation({ ...entry, ...changed }, getText),
      ).rejects.toThrow("identity/directory");
    for (const nation of ["Wales", "Scotland", "Northern Ireland", "Ireland"]) {
      const foreign = { ...entry, nation };
      expect(
        await resolveCandidateLocation(foreign, async () => {
          throw new Error("must not fetch");
        }),
      ).toBe(foreign);
      expect(() => candidateVenue(foreign)).toThrow();
    }
    const unknown = { ...entry, nativeId: "unknown" };
    expect(await resolveCandidateLocation(unknown, getText)).toBe(unknown);
  });

  test("independent object ID/type/amenity/name/postcode/website drift all fail closed", async () => {
    const row = englandLocationEvidence[0];
    const { entry, getText, object } = fixture(row);
    for (const changed of [
      { id: object.id + 1 },
      { type: "way" },
      ...["amenity", "name", "addr:postcode", "website"].map((key) => ({
        tags: { ...object.tags, [key]: "changed" },
      })),
    ])
      await expect(
        resolveCandidateLocation(entry, async (url) =>
          url.includes("openstreetmap.org")
            ? JSON.stringify({ elements: [{ ...object, ...changed }] })
            : getText(url),
        ),
      ).rejects.toThrow("Independent cinema");
    await expect(
      resolveCandidateLocation(entry, async (url) =>
        url === row.addressSource ? "Challenge page" : getText(url),
      ),
    ).rejects.toThrow("First-party");
    await expect(
      resolveCandidateLocation(entry, async (url) =>
        url.includes("postcodes.io")
          ? JSON.stringify({
              result: { country: "Wales", postcode: row.postcode },
            })
          : getText(url),
      ),
    ).rejects.toThrow();
  });

  test("Picturehouse address evidence cannot come from an unrelated page footer", async () => {
    const row = englandLocationEvidence.find((item) => item.nativeId === "031");
    if (!row) throw new Error("Missing Ealing fixture");
    const { entry, getText, html } = fixture(row);
    await expect(
      resolveCandidateLocation(entry, async (url) =>
        url === row.addressSource
          ? `<div class="cinemaAdrass">Another address</div>${html.replace("cinemaAdrass", "footer")}`
          : getText(url),
      ),
    ).rejects.toThrow("First-party");
  });

  test("historical country evidence must match postcode, country code and termination date", async () => {
    const row = englandLocationEvidence.find(
      (item) => item.nativeId === "X11NP",
    );
    if (!row) throw new Error("Missing Manchester fixture");
    const { entry, getText } = fixture(row);
    for (const attributes of [
      {
        pcds: "M3 4AS",
        ctry: "W92000004",
        ctry_name: "Wales",
        doterm: "2015-04-01",
      },
      {
        pcds: "M3 4AT",
        ctry: "E92000001",
        ctry_name: "England",
        doterm: "2015-04-01",
      },
      { pcds: "M3 4AS", ctry: "E92000001", ctry_name: "England", doterm: null },
    ])
      await expect(
        resolveCandidateLocation(entry, async (url) =>
          url.includes("findthatpostcode")
            ? JSON.stringify({ data: { attributes } })
            : getText(url),
        ),
      ).rejects.toThrow();
  });

  test("Northallerton uses an observed place pin, never a computed footprint centre", async () => {
    const row = englandLocationEvidence.find(
      (item) => item.nativeId === "G01OJ",
    );
    if (!row) throw new Error("Missing Northallerton fixture");
    const { entry, getText } = fixture(row);
    const resolved = await resolveCandidateLocation(entry, getText);
    expect([resolved.latitude, resolved.longitude]).toEqual([
      54.339154, -1.4315132,
    ]);
    expect(resolved.coordinateSource).toContain("place_id:");
    await expect(
      resolveCandidateLocation(entry, async (url) => {
        const value = await getText(url);
        return url.includes("openstreetmap.org")
          ? value.replaceAll("54.339", "53.339")
          : value;
      }),
    ).rejects.toThrow("outside the cinema footprint");
  });

  test("live discovery evidence failure removes an old pin and blocks candidateVenue", async () => {
    const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (input: Parameters<typeof fetch>[0]) => {
          const url = String(input);
          if (url.includes("openstreetmap.org"))
            return new Response("unavailable", { status: 503 });
          if (url === "https://api.postcodes.io/postcodes")
            return Response.json({
              result: [{ query: "RH1 1RA", result: null }],
            });
          if (url.includes("cambridge.thelight"))
            return new Response(
              'var __sites = [{"title":"Redhill","url":"https://redhill.thelight.co.uk"}];',
            );
          return new Response(
            '<p class="address">3-11 Gallery Walk, High Street, Redhill, RH1 1RA</p>',
          );
        },
        { preconnect: fetch.preconnect },
      ),
    );
    try {
      const result = await discoverEngland("TheLight", "redhill");
      const entry = result.candidates[0];
      if (!entry) throw new Error("Missing result");
      expect(entry.nation).toBe("Unverified");
      expect(entry.locationSource).toBeNull();
      expect(entry.latitude).toBeNull();
      expect(entry.error).toContain("503");
      expect(() => candidateVenue(entry)).toThrow();
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe("CLI safety", () => {
  test.each([
    undefined,
    "postgres://user@production.example/db",
    "postgres://user@192.168.1.2/db",
    "file:///local",
    "postgres://user@localhost/db?host=production.example",
    "postgres://user@localhost/db?hostaddr=10.0.0.1",
  ])("rejects missing or shared/overridden DB URL %s", (url) => {
    expect(() => assertLocalEnglandDatabase(url)).toThrow();
  });
  test.each([
    "postgres://user@localhost/db",
    "postgresql://user@127.0.0.1/db",
    "postgresql://user@[::1]/db",
  ])("accepts explicit loopback URL %s", (url) => {
    expect(() => assertLocalEnglandDatabase(url)).not.toThrow();
  });
  test.each([
    { args: ["--apply"] },
    { args: ["--apply", "--provider", "MyVue"] },
    { args: ["--provider"] },
    { args: ["--unknown"] },
    { args: ["--live", "--live"] },
    { args: ["--snapshot", "x.json"] },
    { args: ["--osm-node", "123"] },
  ])(
    "rejects incomplete, ambiguous or write-only CLI arguments $args",
    ({ args }) => {
      expect(() => parseEnglandArgs(args)).toThrow();
    },
  );
  test("offline CLI completes with unusable DB URL, returns six reviewable venues", () => {
    const result = Bun.spawnSync(["bun", "scripts/england.ts"], {
      cwd: new URL("../../", import.meta.url).pathname,
      env: { ...process.env, DATABASE_URL: "unusable-database-url" },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString()).venues).toHaveLength(6);
    expect(result.stderr.toString()).toContain("no DB connection/writes");
  });
});
