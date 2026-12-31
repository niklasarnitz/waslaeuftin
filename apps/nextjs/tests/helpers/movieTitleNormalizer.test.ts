import { describe, expect, test } from "bun:test";

import { normalizeMovieTitle } from "@waslaeuftin/core";
import { auditedSneakTitles } from "@waslaeuftin/tests/fixtures/auditedSneakTitles";

describe("normalizeMovieTitle", () => {
  test("extracts only recognized festival edition suffixes", () => {
    for (const tag of ["FFF27", "PFF26"]) {
      expect(normalizeMovieTitle(`Pacific (${tag})`)).toEqual({
        normalizedTitle: "Pacific",
        tags: [tag],
      });
    }
    for (const title of ["Pacific (ABC27)", "Pacific (FFF)", "FFF27 Pacific"])
      expect(normalizeMovieTitle(title).normalizedTitle).toBe(title);
  });

  test("preserves title words while extracting explicit screening and language labels", () => {
    expect(normalizeMovieTitle("Wie verhext (FK)")).toEqual({
      normalizedTitle: "Wie verhext",
      tags: ["FK"],
    });
    expect(normalizeMovieTitle("FK Sarajevo").normalizedTitle).toBe(
      "FK Sarajevo",
    );
    expect(
      normalizeMovieTitle("Broken English: Marianne Faithfull (English)"),
    ).toEqual({
      normalizedTitle: "Broken English: Marianne Faithfull",
      tags: ["English"],
    });
    expect(normalizeMovieTitle("The English Patient - English")).toEqual({
      normalizedTitle: "The English Patient",
      tags: ["English"],
    });
    expect(
      normalizeMovieTitle(
        "Best of Rausch: Film II Stummfilmkonzert mit Tuten&Blasen",
      ),
    ).toEqual({
      normalizedTitle: "Film II",
      tags: ["Best of Rausch", "Stummfilmkonzert mit Tuten&Blasen"],
    });
    expect(
      normalizeMovieTitle("A History of Ukrainian Cinema").normalizedTitle,
    ).toBe("A History of Ukrainian Cinema");
  });

  test("keeps special screenings and named shorts as tags without erasing sequels", () => {
    expect(
      normalizeMovieTitle(
        'Sommerkino 2026: Der Kater mit Hut (mit Kurzfilm "Daffy Season")',
      ),
    ).toEqual({
      normalizedTitle: "Der Kater mit Hut",
      tags: ["Sommerkino 2026", 'mit Kurzfilm "Daffy Season"'],
    });
    expect(
      normalizeMovieTitle("(ani-mittwoch) Dune 2 - Die Rückkehr")
        .normalizedTitle,
    ).toBe("Dune 2 - Die Rückkehr");
    expect(normalizeMovieTitle("Dune (mit Teil 2)").normalizedTitle).toBe(
      "Dune (mit Teil 2)",
    );
  });

  test.each([
    ["  *The   Matrix (OV)* | CinemaxX  ", "The Matrix", ["OV"]],
    ["  **Sneak   Over | CinemaxX** ", "Sneak Over", []],
    [" *OV-Sneak* | CinemaxX ", "OV-Sneak", ["Sneak", "OV"]],
    ["  M*A*S*H | CinemaxX  ", "M*A*S*H", []],
  ])("cleans provider presentation centrally: %s", (raw, title, tags) => {
    expect(normalizeMovieTitle(raw)).toEqual({
      normalizedTitle: title,
      tags,
    });
  });

  test.each(auditedSneakTitles)(
    "preserves surprise-screening titles and extracts Sneak metadata: %s",
    (title) => {
      expect(normalizeMovieTitle(title).normalizedTitle).toBe(
        title === "Sneak  Preview" ? "Sneak Preview" : title,
      );
      expect(normalizeMovieTitle(title).tags).toContain("Sneak");
    },
  );

  test("distinguishes Sneak language metadata from actual film names", () => {
    expect(normalizeMovieTitle("OV-Sneak").tags).toEqual(["Sneak", "OV"]);
    expect(
      normalizeMovieTitle("CineSneak : The original surprise").tags,
    ).toEqual(["Sneak", "OV"]);
    expect(normalizeMovieTitle("Sneak Preview (OmU)").tags).toEqual([
      "Sneak",
      "OmU",
    ]);
    expect(normalizeMovieTitle("SNEAK ORIGINAL OV/OmU").tags).toEqual([
      "Sneak",
      "OV",
      "OmU",
    ]);
    for (const title of ["Sneak Over", "Sneaks", "Sneakers - Die Lautlosen"]) {
      expect(normalizeMovieTitle(title)).toEqual({
        normalizedTitle: title,
        tags: [],
      });
    }
  });

  test("Basic movie titles with no tags", () => {
    expect(normalizeMovieTitle("The Matrix")).toEqual({
      normalizedTitle: "The Matrix",
      tags: [],
    });
    expect(normalizeMovieTitle("Blade Runner")).toEqual({
      normalizedTitle: "Blade Runner",
      tags: [],
    });
  });

  test("Extracting single tags from brackets containing metadata markers", () => {
    expect(normalizeMovieTitle("The Matrix (OV)")).toEqual({
      normalizedTitle: "The Matrix",
      tags: ["OV"],
    });
    expect(normalizeMovieTitle("Dune (3D)")).toEqual({
      normalizedTitle: "Dune",
      tags: ["3D"],
    });
  });

  test.each([
    ["WERWULF - V. O.", "WERWULF"],
    ["DUNE - PARTE TRE | 70mm - V.O.S.", "DUNE - PARTE TRE"],
    ["V.O.SOTT.ITA. - ROCKY SONO IO", "ROCKY SONO IO"],
    ["V. O. SOTT ITA FJORD", "FJORD"],
    ["Wild Horse Nine - Vo Sub Ita", "Wild Horse Nine"],
    ["(Lingua Originale) Werwulf", "Werwulf"],
    ["Werwulf (Vos)", "Werwulf"],
    ["I PLAY ROCKY - ORIGINAL LANGUAGE", "I PLAY ROCKY"],
    [
      "Dune - Parte tre - ORIGINAL VERSION sottotitoli in italiano",
      "Dune - Parte tre",
    ],
  ])("Italian original versions share the film title: %s", (raw, title) => {
    const { normalizedTitle, tags } = normalizeMovieTitle(raw);
    expect(normalizedTitle).toBe(title);
    expect(tags).toContain("Original Version");
  });

  test.each([
    "Reinaert de Vos",
    "Con vos",
    "Vo Nguyen Giap",
    "Henry V. O'Neil",
  ])("Similar words stay part of the title: %s", (title) => {
    expect(normalizeMovieTitle(title)).toEqual({
      normalizedTitle: title,
      tags: [],
    });
  });

  test("Extracting multiple tags from brackets separated by commas/slashes", () => {
    expect(normalizeMovieTitle("Dune (OV/3D)")).toEqual({
      normalizedTitle: "Dune",
      tags: ["OV", "3D"],
    });
    expect(normalizeMovieTitle("Dune (IMAX, 2D)")).toEqual({
      normalizedTitle: "Dune",
      tags: ["IMAX", "2D"],
    });
    expect(normalizeMovieTitle("Avatar (3D, OV, IMAX)")).toEqual({
      normalizedTitle: "Avatar",
      tags: ["3D", "OV", "IMAX"],
    });
  });

  test("Extracting standalone tags matching TAG_PATTERN not in brackets", () => {
    expect(normalizeMovieTitle("Avatar 3D")).toEqual({
      normalizedTitle: "Avatar",
      tags: ["3D"],
    });
    expect(normalizeMovieTitle("Oppenheimer 70mm")).toEqual({
      normalizedTitle: "Oppenheimer",
      tags: ["70mm"],
    });
    expect(normalizeMovieTitle("Die Odyssee 70 mm")).toEqual({
      normalizedTitle: "Die Odyssee",
      tags: ["70mm"],
    });
    expect(normalizeMovieTitle("Tenet IMAX")).toEqual({
      normalizedTitle: "Tenet",
      tags: ["IMAX"],
    });
    expect(normalizeMovieTitle("Some Movie Preview")).toEqual({
      normalizedTitle: "Some Movie",
      tags: ["Preview"],
    });
  });

  test("Extracting combination of bracket and standalone tags", () => {
    expect(normalizeMovieTitle("Avatar 3D (OV)")).toEqual({
      normalizedTitle: "Avatar",
      tags: ["OV", "3D"],
    });
    expect(normalizeMovieTitle("Tenet IMAX (English)")).toEqual({
      normalizedTitle: "Tenet",
      tags: ["English", "IMAX"],
    });
  });

  test("Removing TAG_PATTERN and specific trailing characters like dashes and extra spaces from the base title", () => {
    expect(normalizeMovieTitle("Deadpool - 3D")).toEqual({
      normalizedTitle: "Deadpool",
      tags: ["3D"],
    });
    expect(normalizeMovieTitle("Movie Name – 2D")).toEqual({
      normalizedTitle: "Movie Name",
      tags: ["2D"],
    });
    expect(normalizeMovieTitle("Movie Name — OV")).toEqual({
      normalizedTitle: "Movie Name",
      tags: ["OV"],
    });
    expect(normalizeMovieTitle("Spider-Man: No Way Home - IMAX")).toEqual({
      normalizedTitle: "Spider-Man: No Way Home",
      tags: ["IMAX"],
    });
  });

  test("Retaining brackets that don't contain metadata markers", () => {
    expect(normalizeMovieTitle("Blade Runner (Director's Cut)")).toEqual({
      normalizedTitle: "Blade Runner (Director's Cut)",
      tags: [],
    });
    expect(normalizeMovieTitle("Star Wars (Episode IV)")).toEqual({
      normalizedTitle: "Star Wars (Episode IV)",
      tags: [],
    });
    expect(normalizeMovieTitle("Some Movie (2024)")).toEqual({
      normalizedTitle: "Some Movie",
      tags: [],
    });
  });

  test("Tag deduplication", () => {
    expect(normalizeMovieTitle("Avatar 3D (3D)")).toEqual({
      normalizedTitle: "Avatar",
      tags: ["3D"],
    });
    expect(normalizeMovieTitle("Movie (OV) OV")).toEqual({
      normalizedTitle: "Movie",
      tags: ["OV"],
    });
  });

  test("Tag canonicalization based on the canonicalizeTag function mapping", () => {
    expect(normalizeMovieTitle("Movie (omu)")).toEqual({
      normalizedTitle: "Movie",
      tags: ["OmU"],
    });
    expect(normalizeMovieTitle("Movie (omeu)")).toEqual({
      normalizedTitle: "Movie",
      tags: ["OmEU"],
    });
    expect(normalizeMovieTitle("Movie (dolby atmos)")).toEqual({
      normalizedTitle: "Movie",
      tags: ["Dolby Atmos"],
    });
    expect(normalizeMovieTitle("Movie (sneak)")).toEqual({
      normalizedTitle: "Movie",
      tags: ["Sneak"],
    });
    expect(normalizeMovieTitle("Movie (screenx)")).toEqual({
      normalizedTitle: "Movie",
      tags: ["ScreenX"],
    });
    expect(normalizeMovieTitle("Movie (4dx)")).toEqual({
      normalizedTitle: "Movie",
      tags: ["4DX"],
    });
    expect(normalizeMovieTitle("Movie (laser)")).toEqual({
      normalizedTitle: "Movie",
      tags: ["Laser"],
    });
  });

  test("Empty brackets and whitespace handling", () => {
    expect(normalizeMovieTitle("Movie ()")).toEqual({
      normalizedTitle: "Movie",
      tags: [],
    });
    expect(normalizeMovieTitle("Movie (  )")).toEqual({
      normalizedTitle: "Movie",
      tags: [],
    });
    expect(normalizeMovieTitle("  Movie  (OV)  ")).toEqual({
      normalizedTitle: "Movie",
      tags: ["OV"],
    });
  });

  test("Removing trailing commas, dashes and extra spaces from the base title", () => {
    expect(normalizeMovieTitle("Some Movie - ")).toEqual({
      normalizedTitle: "Some Movie",
      tags: [],
    });
    expect(normalizeMovieTitle("Another Movie , ")).toEqual({
      normalizedTitle: "Another Movie",
      tags: [],
    });
    expect(normalizeMovieTitle("Movie (IMAX) - ")).toEqual({
      normalizedTitle: "Movie",
      tags: ["IMAX"],
    });
  });

  test("HTML entity decoding and smart quote normalization", () => {
    expect(normalizeMovieTitle("Minions &amp; Monster")).toEqual({
      normalizedTitle: "Minions & Monster",
      tags: [],
    });
    expect(normalizeMovieTitle("Mel Brook´s Spaceballs")).toEqual({
      normalizedTitle: "Mel Brook's Spaceballs",
      tags: [],
    });
    expect(normalizeMovieTitle("Virgina Woolf’s Night & Day")).toEqual({
      normalizedTitle: "Virgina Woolf's Night & Day",
      tags: [],
    });
  });

  test("Extracting extended metadata tags (Live Action, Extended Version, englische Fassung, years)", () => {
    expect(normalizeMovieTitle("Vaiana (Live Action)")).toEqual({
      normalizedTitle: "Vaiana",
      tags: ["Live Action"],
    });
    expect(normalizeMovieTitle("Backrooms (Extended Version)")).toEqual({
      normalizedTitle: "Backrooms",
      tags: ["Extended Version"],
    });
    expect(normalizeMovieTitle("Paw Patrol 3 (englische Fassung)")).toEqual({
      normalizedTitle: "Paw Patrol 3",
      tags: ["English"],
    });
    expect(
      normalizeMovieTitle(
        "Lustiges Pettersson und Findus Mitmachkino 2 (2026)",
      ),
    ).toEqual({
      normalizedTitle: "Lustiges Pettersson und Findus Mitmachkino 2",
      tags: [],
    });
  });

  test("Extracting opera and event cinema affixes", () => {
    expect(normalizeMovieTitle("MET 2026/27 Giuseppe Verdi: OTELLO")).toEqual({
      normalizedTitle: "OTELLO",
      tags: ["MET Opera", "Giuseppe Verdi"],
    });
    expect(
      normalizeMovieTitle("Lotte und Totte - Mein erster Kinobesuch"),
    ).toEqual({
      normalizedTitle: "Lotte und Totte",
      tags: ["Mein erster Kinobesuch"],
    });
  });

  test("Extracting extended edition, open air, eberhofer krimi, and 70mm affixes", () => {
    expect(
      normalizeMovieTitle("Backrooms Everything Must Go (Extended Version)"),
    ).toEqual({
      normalizedTitle: "Backrooms",
      tags: ["Extended Version", "Everything Must Go"],
    });
    expect(normalizeMovieTitle("Die Odyssee 70 mm")).toEqual({
      normalizedTitle: "Die Odyssee",
      tags: ["70mm"],
    });
    expect(
      normalizeMovieTitle("Steckerlfischfiasko - Ein Eberhofer Krimi"),
    ).toEqual({
      normalizedTitle: "Steckerlfischfiasko",
      tags: ["Eberhofer-Krimi"],
    });
    expect(normalizeMovieTitle("Steckerlfischfiasko - Open Air")).toEqual({
      normalizedTitle: "Steckerlfischfiasko",
      tags: ["Open Air"],
    });
  });
});
