/* eslint-disable @typescript-eslint/await-thenable -- Bun async matchers. */
import { afterEach, expect, spyOn, test } from "bun:test";

import { getSvanekeProgramme } from "../src/providers/danish-local/svaneke";

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
afterEach(() => fetchSpy?.mockRestore());

// Reduced from Kultunaut venue 201428, 28 December 2026.
function event(
  id = "20543935",
  date = "Tir. 29. dec. 2026 kl. 19:45",
  name = "Faderhuset",
  genre = "Dokumentar",
  poster = "/perl/images/film/7107350/W520H280_plakat.jpg",
) {
  return `<div class="product" data-arrnr="${id}">
    <a class="product-content" href="https://unrelated.example/checkout">
    <div class="kult-image"><img src="${poster}"></div>
    <span class="genre_cat">${genre}</span><h3><strong>${name}</strong></h3>
    <time>${date}, <b>Svaneke Bio</b></time></a></div>`;
}
function serve(events: string, status = 200) {
  const html = `<h2 class="related_sted">Det sker: Svaneke Bio</h2>
    <div id="layout-arrlist" class="sted_arrlist">${events}</div>`;
  const bytes = Uint8Array.from(html, (char) => char.charCodeAt(0));
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(new Response(bytes, { status })),
  );
}

test("Svaneke reads explicit years across New Year, local times and public sources", async () => {
  serve(
    event() +
      event("20543938", "Tor. 7. jan. 2027 kl. 19:45", "Over stregen") +
      event("9", "Søn. 4. jul. 2027 kl. 9:05", "Blå måne &amp; sne"),
  );
  const screenings = await getSvanekeProgramme();
  expect(screenings).toHaveLength(3);
  expect(screenings[0]).toEqual({
    name: "Faderhuset",
    date: "2026-12-29",
    time: "19:45",
    filmId: "7107350",
    sessionId: "20543935",
    sourceUrl:
      "https://www.kultunaut.dk/perl/arrmore/type-nynaut?ArrNr=20543935",
  });
  expect(screenings[1]?.date).toBe("2027-01-07");
  expect(screenings[2]?.name).toBe("Blå måne & sne");
  expect(screenings[2]?.time).toBe("09:05");
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy?.mock.calls[0]?.[0]).toBe(
    "https://www.kultunaut.dk/perl/sted/type-nynaut/nr-201428",
  );
  expect(fetchSpy?.mock.calls[0]?.[1]?.method).toBeUndefined();
});

test("Svaneke excludes lectures, non-films, duplicates and untrustworthy dates", async () => {
  serve(
    event() +
      event() +
      event("2", undefined, "Videnskab", "Foredrag") +
      event("3", undefined, "Musik", "Koncert", "/images/event.jpg") +
      event("4", "Ons. 30. dec. kl. 19:45") +
      event("5", "Tir. 31. feb. 2027 kl. 19:45") +
      event("6", "Tir. 29. dec. 2026 kl. 24:00") +
      event("7", undefined, "Aflyst: Faderhuset"),
  );
  expect(await getSvanekeProgramme()).toHaveLength(1);
});

test("Svaneke does not roll explicit past years into future dates (caller filters)", async () => {
  serve(event("1", "Tir. 29. dec. 2020 kl. 19:45"));
  expect((await getSvanekeProgramme())[0]?.date).toBe("2020-12-29");
});

test("Svaneke accepts a recognised empty venue programme", async () => {
  serve("");
  expect(await getSvanekeProgramme()).toEqual([]);
});

test("Svaneke rejects HTTP failures and unrelated markup", async () => {
  serve("", 503);
  await expect(getSvanekeProgramme()).rejects.toThrow("HTTP 503");
  fetchSpy?.mockRestore();
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(new Response("<h1>Maintenance</h1>")),
  );
  await expect(getSvanekeProgramme()).rejects.toThrow(
    "unexpected venue programme",
  );
});
