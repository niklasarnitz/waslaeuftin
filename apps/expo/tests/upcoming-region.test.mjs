import { expect, test } from "bun:test";

import { upcomingRegion } from "@waslaeuftin/expo/utils/upcoming-region";

test("Up Next follows the current country over the phone's locale and time zone", () => {
  expect(upcomingRegion("gb", "de-AT", "Europe/Berlin")).toBe("GB");
  expect(upcomingRegion("ie", "de-AT", "Europe/Berlin")).toBe("IE");
  expect(upcomingRegion("AT", "en-GB", "Europe/London")).toBe("AT");
  expect(upcomingRegion("DE", "en-GB", "Europe/Vienna")).toBe("DE");
  expect(upcomingRegion("it", "de-DE", "Europe/Copenhagen")).toBe("IT");
  expect(upcomingRegion("DK", "de-DE", "Europe/Rome")).toBe("DK");
});

test("when location is unavailable use the local zone, then supported device region", () => {
  expect(upcomingRegion(null, "de-DE", "Europe/London")).toBe("GB");
  expect(upcomingRegion(null, "de-DE", "Europe/Dublin")).toBe("IE");
  expect(upcomingRegion(null, "en-IE", "UTC")).toBe("IE");
  expect(upcomingRegion(undefined, "en-US", "Europe/Vienna")).toBe("AT");
  expect(upcomingRegion(null, "en-AT", "UTC")).toBe("AT");
  expect(upcomingRegion(null, "en-DK", "Europe/Rome")).toBe("IT");
  expect(upcomingRegion(null, "it-IT", "Europe/Copenhagen")).toBe("DK");
  expect(upcomingRegion(null, "da-DK", "UTC")).toBe("DK");
  expect(upcomingRegion(null, "it-IT", "UTC")).toBe("IT");
  expect(upcomingRegion("FR", "en-US", "Europe/Paris")).toBe("DE");
});
