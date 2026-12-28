import { describe, expect, test } from "bun:test";

import type { RequestCinemaFormData } from "@waslaeuftin/validators";
import { requestCinemaResolver } from "@waslaeuftin/app/request-cinema/validation";

const valid = {
  cinemaName: "  Example Cinema  ",
  city: "  London  ",
  cinemaHomepageUrl: "https://example.com",
};

function validate(english: boolean, values: RequestCinemaFormData) {
  return requestCinemaResolver(english)(values, undefined, {
    fields: {},
    shouldUseNativeValidation: false,
  });
}

describe.each([false, true])(
  "cinema request validation (English: %s)",
  (english) => {
    test("preserves the shared schema's trimming", async () => {
      const result = await validate(english, valid);
      expect(result.errors).toEqual({});
      expect(result.values).toEqual({
        ...valid,
        cinemaName: "Example Cinema",
        city: "London",
      });
    });

    test("localises required and single-line errors", async () => {
      const result = await validate(english, {
        ...valid,
        cinemaName: " ",
        city: "London\nBerlin",
      });
      expect(result.errors.cinemaName?.message).toBe(
        english
          ? "This field must not be empty."
          : "Die Eingabe darf nicht leer sein.",
      );
      expect(result.errors.city?.message).toBe(
        english
          ? "Please enter a single line only."
          : "Bitte nur eine Zeile eingeben.",
      );
    });

    test.each(["", "not a url", "ftp://example.com", "javascript:alert(1)"])(
      "rejects unsafe or invalid website %s",
      async (cinemaHomepageUrl) => {
        const result = await validate(english, { ...valid, cinemaHomepageUrl });
        expect(result.errors.cinemaHomepageUrl?.message).toBe(
          english
            ? "Please enter a valid HTTP or HTTPS address."
            : "Bitte eine gültige HTTP- oder HTTPS-Adresse eingeben.",
        );
        expect(result.values).toEqual({});
      },
    );

    test.each(["http://example.com", "https://example.com"])(
      "allows %s",
      async (cinemaHomepageUrl) => {
        expect(
          (await validate(english, { ...valid, cinemaHomepageUrl })).errors,
        ).toEqual({});
      },
    );

    test("localises all length limits without changing them", async () => {
      const result = await validate(english, {
        cinemaName: "x".repeat(121),
        city: "x".repeat(101),
        cinemaHomepageUrl: `https://example.com/${"x".repeat(2048)}`,
      });
      for (const name of ["cinemaName", "city", "cinemaHomepageUrl"] as const) {
        expect(result.errors[name]?.type).toBe("too_big");
        expect(result.errors[name]?.message).toBe(
          english ? "This value is too long." : "Die Eingabe ist zu lang.",
        );
      }
    });
  },
);
