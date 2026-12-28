import { expect, test } from "bun:test";

import { isIrishVueCinema } from "@waslaeuftin/cinema-providers/server";
import { nativeProviderWhere } from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";

import { irelandPlan, runIreland } from "../../scripts/ireland";
import { validateIrelandLocations } from "../../scripts/ireland-location-evidence";

test("Irish registrations select one refresh source per physical venue", () => {
  const venues = irelandPlan();
  expect(venues).toHaveLength(63);
  const keys = new Set<string>();
  for (const venue of venues) {
    expect(venue.country).toBe("IRELAND");
    if (venue.provider === "MyVue") {
      expect(isIrishVueCinema(Number(venue.mapping.myVueCinemaId))).toBe(true);
    } else {
      expect(venue.mapping).toMatchObject(nativeProviderWhere[venue.provider]);
    }
    keys.add(`${venue.provider}:${venue.id}`);
  }
  expect(keys.size).toBe(venues.length);
  expect(irelandPlan("Omniplex", "cork")[0]?.mapping).toEqual({
    irelandProvider: "Omniplex",
    irelandCinemaId: "cork",
  });
  expect(irelandPlan("Arc", "cork")[0]?.mapping).toEqual({
    irelandProvider: "Arc",
    irelandCinemaId: "cork",
  });
});

test("rejects cross-border and ambiguous selections before fetching or writing", async () => {
  expect(() => irelandPlan("MyVue", "10030")).toThrow("Unknown");
  expect(() => irelandPlan("IMC", "ballymena")).toThrow("Unknown");
  expect(() => irelandPlan(undefined, "cork")).toThrow("--provider");
  await expect(runIreland(["--provider", "IMC", "--apply"])).rejects.toThrow(
    "--review",
  );
});

test("Vue map and address must still agree with the reviewed venue", async () => {
  const venues = irelandPlan("MyVue", "10094");
  const html = `<iframe src="https://www.google.com/maps/embed/v1/place?key=test&amp;q=53.52158829970804, -6.414206375662223"></iframe>
    <address class="cinema-location__address">Ashbourne Retail Park<br/>Ballybin Road<br/>Ashbourne<br/>A84 YX83</address>`;
  const check = (body: string) =>
    validateIrelandLocations(venues, () => Promise.resolve(body));
  await check(html);
  await expect(check(html.replace("YX83", "YX84"))).rejects.toThrow("address");
  await expect(check(html.replace("-6.414", "-6.415"))).rejects.toThrow(
    "coordinates",
  );
  await expect(check("Just a moment...")).rejects.toThrow("coordinates");
});

test("OSM lookup checks exact feature, name, class, pin and street", async () => {
  const venues = irelandPlan("MoviesAt", "swords");
  const row = {
    osm_type: "node",
    osm_id: 1518906877,
    category: "amenity",
    type: "cinema",
    name: "Movies@Swords",
    lat: "53.4546763",
    lon: "-6.2191633",
    address: {
      country_code: "ie",
      road: "Malahide Road",
      town: "Swords",
      county: "County Dublin",
    },
  };
  const check = (rows: unknown[]) =>
    validateIrelandLocations(venues, (url) => {
      expect(url).toContain("lookup?osm_ids=N1518906877&");
      return Promise.resolve(JSON.stringify(rows));
    });
  await check([row]);
  for (const rows of [
    [],
    [row, row],
    [{ ...row, osm_type: "way" }],
    [{ ...row, type: "mall" }],
    [{ ...row, name: "Another cinema" }],
    [{ ...row, lat: "53.4546764" }],
  ]) {
    await expect(check(rows)).rejects.toThrow("OSM");
  }
  await expect(
    check([{ ...row, address: { ...row.address, road: "Main Street" } }]),
  ).rejects.toThrow("address");
});

test("IMC does not accept another card's address or refetch the directory", async () => {
  const venues = [
    ...irelandPlan("IMC", "ballina"),
    ...irelandPlan("IMC", "carlow"),
  ];
  const rows = venues.map((v) => ({
    osm_type: "node",
    osm_id: Number(v.coordinateSource.split("/").at(-1)),
    category: "amenity",
    type: "cinema",
    name: v.id === "ballina" ? "IMC Ballina" : "IMC",
    lat: String(v.latitude),
    lon: String(v.longitude),
    address: { country_code: "ie" },
  }));
  const card = (id: string, address: string) =>
    `<h3 class="card-title text-start">${id}</h3><div class="card-text text-start">${address}</div><div class="button-wrapper"><a href="/film-times/${id}/today/" class="btn-view-cinema">View</a></div>`;
  let calls = 0;
  const check = (swap: boolean) =>
    validateIrelandLocations(venues, (url) => {
      if (url.startsWith("https://nominatim.openstreetmap.org/"))
        return Promise.resolve(JSON.stringify(rows));
      expect(url).toBe("https://imc.ie/");
      calls++;
      return Promise.resolve(
        card(
          swap ? "carlow" : "ballina",
          "Mcdermott Street Ballina County Mayo F26 XN76",
        ) +
          card(
            swap ? "ballina" : "carlow",
            "Fairgreen Shopping Centre, Barrack Street Carlow County Carlow R93 R1H3",
          ),
      );
    });
  await check(false);
  expect(calls).toBe(1);
  await expect(check(true)).rejects.toThrow("address");
});
