import { expect, test } from "bun:test";

import { prefersEnglish } from "@waslaeuftin/lib/language-server";

test("the saved language wins over the browser's supported languages", () => {
  expect(prefersEnglish("en", "de-AT")).toBe(true);
  expect(prefersEnglish("de", "en-GB")).toBe(false);
  expect(prefersEnglish(undefined, "fr, de;q=0.5, en-GB;q=0.8")).toBe(true);
  expect(prefersEnglish(undefined, "de-AT,en-US")).toBe(false);
  expect(prefersEnglish("unknown", "fr, en;q=0")).toBe(false);
});
