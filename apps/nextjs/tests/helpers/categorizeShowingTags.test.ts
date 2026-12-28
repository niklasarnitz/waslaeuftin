import { describe, expect, test } from "bun:test";

import {
  ACCESSIBILITY_OPTIONS,
  categorizeShowingTags,
  isShowingMatchingFilters,
} from "@waslaeuftin/core";

describe("categorizeShowingTags", () => {
  test("categorizes 70mm and format tags correctly", () => {
    const result = categorizeShowingTags(
      ["70mm"],
      ["Saal 1", "Barrierefrei", "Rollstuhl"],
    );
    expect(result.prominentTags).toEqual(["70mm"]);
    expect(result.infoItems).toEqual(["Saal 1", "Barrierefrei", "Rollstuhl"]);
  });

  test("handles 70 mm with space in raw title tags or additional data", () => {
    const result = categorizeShowingTags([], ["70 mm", "Atmos", "Kino 2"]);
    expect(result.prominentTags).toEqual(["70mm", "Atmos"]);
    expect(result.infoItems).toEqual(["Kino 2"]);
  });

  test("categorizes OV, IMAX, Atmos, and 3D properly", () => {
    const result = categorizeShowingTags(
      ["IMAX"],
      ["OV", "Dolby Atmos", "FSK 12"],
    );
    expect(result.prominentTags).toEqual(["OV", "IMAX", "Atmos"]);
    expect(result.infoItems).toEqual(["FSK 12"]);
  });

  test("deduplicates redundant format tags and places remaining metadata in infoItems", () => {
    const result = categorizeShowingTags(
      ["OV"],
      [
        "Spanisch",
        "Sondervorstellung",
        "V-MAX",
        "OV (Originalversion)",
        "OmU",
        "2D",
        "FSK 6",
        "Barrierefrei",
        "Rollstuhl",
      ],
    );
    expect(result.prominentTags).toEqual(["OV", "OmU", "2D", "V-MAX"]);
    expect(result.infoItems).toEqual([
      "Spanisch",
      "Sondervorstellung",
      "FSK 6",
      "Barrierefrei",
      "Rollstuhl",
    ]);
  });

  test("returns empty arrays when no tags or additional data exist", () => {
    const result = categorizeShowingTags([], null);
    expect(result.prominentTags).toEqual([]);
    expect(result.infoItems).toEqual([]);
    expect(result.auditorium).toBeNull();
    expect(result.accessibility).toEqual([]);
  });

  test("shows premium formats and one badge per format", () => {
    expect(
      categorizeShowingTags(
        ["OmEU"],
        ["OmeU", "iSense", "Dolby Vision 2D", "Dolby 7.1"],
      ),
    ).toMatchObject({
      prominentTags: ["OmEU", "2D", "iSense", "Dolby Vision", "Dolby 7.1"],
      infoItems: [],
    });
  });

  test.each([
    [["IMAX 3D"]],
    [["IMAX3D"]],
    [["IMAX", "3D"]],
    [["3D", "IMAX", "3D", "IMAX 3D", "IMAX"]],
  ])("combines %j into one IMAX 3D badge", (labels) => {
    expect(categorizeShowingTags([], labels).prominentTags).toEqual([
      "IMAX 3D",
    ]);
    expect(categorizeShowingTags(labels, []).prominentTags).toEqual([
      "IMAX 3D",
    ]);
  });
});

describe("auditorium", () => {
  test.each<[string[], string | null]>([
    [["Saal 1"], "Saal 1"],
    [["Kino 02 iSense", "iSense"], "Kino 02 iSense"],
    [["Kino 2", "Kino 02 iSense"], "Kino 02 iSense"],
    [["Kino 02 XL"], "Kino 02 XL"],
    [["Saal 3 IMAX 3D"], "Saal 3 IMAX"],
    [["Saal 1, OmU"], "Saal 1"],
    [["OV | Kino 4 Dolby Atmos"], "Kino 4"],
    [["Goldener Saal"], "Goldener Saal"],
    [["1"], null],
    [["Kino"], null],
    [["Kino 3D"], null],
    [["Kino 35 mm"], null],
    [["Kino 2026"], null],
    [["Kino 18:30"], null],
    [["Kino 2 für 1"], null],
    [["Saal 1 + 2"], null],
    [["Sommerkino 2"], null],
    [["Saal 1", "Saal 2"], null],
  ])("%j is %p", (labels, expected) => {
    expect(categorizeShowingTags([], labels).auditorium).toBe(expected);
  });

  test("keeps raw room and access labels that also name a format", () => {
    const labels = ["Kino 02 iSense", "Saal 3 IMAX", "OmU SDH", "Kino 3D"];
    expect(categorizeShowingTags([], labels).infoItems).toEqual([
      "Kino 02 iSense",
      "Saal 3 IMAX",
      "OmU SDH",
    ]);
  });
});

const matches = (labels: string[], selectedTags: string[]) =>
  isShowingMatchingFilters("2099-12-26T19:00:00Z", labels, {
    selectedTags,
    timeWindow: "all",
  });

describe("accessibility", () => {
  test("exposes the filter labels", () => {
    expect(ACCESSIBILITY_OPTIONS).toEqual([
      "Rollstuhlplätze",
      "Audiodeskription",
      "SDH",
      "GRETA",
      "Hörschleife",
    ]);
  });

  test.each<[string[], string[]]>([
    ...ACCESSIBILITY_OPTIONS.map((label): [string[], string[]] => [
      [label],
      [label],
    ]),
    [["2 Rollstuhlplätze"], ["Rollstuhlplätze"]],
    [["Plätze für Rollstuhlfahrer"], ["Rollstuhlplätze"]],
    [["Audio Description"], ["Audiodeskription"]],
    [["Untertitel für Gehörlose und Hörgeschädigte"], ["SDH"]],
    [["GRETA APP"], ["GRETA"]],
    [["Greta & Starks"], ["GRETA"]],
    [["Induktionsschleife"], ["Hörschleife"]],
    [["Ho\u0308rschleife"], ["Hörschleife"]],
    [
      ["Hörschleife, SDH", "Audiodeskription", "SDH"],
      ["Audiodeskription", "SDH", "Hörschleife"],
    ],
    [["Rollstuhl", "Barrierefrei", "rollstuhlgerecht"], []],
    [["OmU", "Deutsche Untertitel", "Closed Captions"], []],
    [["Regie: Greta Gerwig", "mit Greta Scarano"], []],
    [["Keine Rollstuhlplätze"], []],
    [["Rollstuhlplätze: 0"], []],
    [["Rollstuhlplätze ausverkauft"], []],
    [["ohne Audiodeskription"], []],
    [["Audiodeskription nicht verfügbar"], []],
    [["Hörschleife auf Anfrage"], []],
    [["SDH?"], []],
    [["evtl. GRETA App"], []],
    [["Rollstuhlplätze", "keine Rollstuhlplätze mehr"], []],
  ])("%j states %j, for display and filters alike", (labels, expected) => {
    expect(categorizeShowingTags([], labels).accessibility).toEqual(expected);
    for (const option of ACCESSIBILITY_OPTIONS) {
      expect(matches(labels, [option])).toBe(expected.includes(option));
    }
  });
});

describe("isShowingMatchingFilters", () => {
  test("assistance labels and denied formats do not assert a version", () => {
    const labels = [
      "Untertitel für Gehörlose",
      "Audiodeskription Englisch",
      "Kein 3D",
    ];
    expect(categorizeShowingTags([], labels).prominentTags).toEqual([]);
    for (const tag of ["OmU", "OV", "3D"])
      expect(matches(labels, [tag])).toBe(false);
    expect(matches(labels, ["SDH", "Audiodeskription"])).toBe(true);
  });

  test("requires every selected feature in the same showing", () => {
    const labels = ["Kino 02 iSense", "OmU", "GRETA APP"];
    expect(matches(labels, ["iSense", "OmU", "GRETA"])).toBe(true);
    expect(matches(labels, ["iSense", "GRETA", "SDH"])).toBe(false);
  });

  test.each<[string[], string[], boolean]>([
    [
      ["Online buchbar", "Wenige Plätze", "Ticketpreis: 11,99 €"],
      ["Preis angegeben", "Online buchbar"],
      true,
    ],
    [["Online buchbar", "Ausverkauft"], ["Online buchbar"], false],
    [["Reservierbar", "Online nicht buchbar"], ["Reservierbar"], true],
    [["Reservierbar", "Online nicht buchbar"], ["Online buchbar"], false],
    [["Ticketpreis: ab 9,49 €"], ["Preis angegeben"], true],
    [["Eintritt frei"], ["Preis angegeben"], true],
    [
      ["3D Zuschlag 3,00 €", "Kinder 5,00 €", "Ticketpreis: 0,00 €"],
      ["Preis angegeben"],
      false,
    ],
    [
      ["Ticketpreis: 8,00 €", "Ticketpreis: 12,00 €"],
      ["Preis angegeben"],
      false,
    ],
    [["IMAX", "3D"], ["IMAX 3D"], true],
    [["IMAX 3D"], ["IMAX", "3D"], true],
    [["IMAX3D"], ["IMAX", "3D"], true],
    [["IMAX"], ["IMAX 3D"], false],
    [["3D"], ["IMAX 3D"], false],
    [["OmEU"], ["OmeU"], true],
    [["Dolby Vision"], ["Dolby Vision"], true],
    [["Dolby 7.1"], ["Dolby 7.1"], true],
    [["Dolby"], ["Dolby 7.1"], false],
    [["Dolby 7.1"], ["Atmos"], false],
  ])("%j with filters %j: %p", (labels, selected, expected) => {
    expect(matches(labels, selected)).toBe(expected);
  });
});
