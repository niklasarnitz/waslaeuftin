import { expect, test } from "bun:test";

import { parseLondonTime } from "@waslaeuftin/cinema-providers/internal/providers/londonTime";

test("London local starts require exactly one possible instant", () => {
  expect(parseLondonTime("2027-07-01T00:15:00")).toEqual(
    new Date("2027-06-30T23:15Z"),
  );
  expect(parseLondonTime("2026-12-31T23:30:00")).toEqual(
    new Date("2026-12-31T23:30Z"),
  );
  for (const value of [
    "2027-03-28T01:30:00",
    "2027-10-31T01:30:00",
    "2027-02-29T11:00:00",
  ]) {
    expect(() => parseLondonTime(value)).toThrow();
  }
});
