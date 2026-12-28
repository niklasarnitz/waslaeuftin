import { afterAll, beforeEach, expect, test } from "bun:test";

import {
  mergePreferences,
  preferenceChange,
} from "@waslaeuftin/helpers/accountPreferences";
import {
  applyPreferences,
  clearPreferenceSync,
  readPreferenceChange,
} from "@waslaeuftin/hooks/accountPreferences";
import {
  readCinemaChoices,
  toggleExclusion,
  togglePin,
} from "@waslaeuftin/hooks/useCinemaPreferences";
import {
  addArea,
  readSavedAreas,
  removeArea,
  selectArea,
  setAreaRadius,
} from "@waslaeuftin/hooks/useSavedAreas";
import {
  applySearches,
  connectSearches,
  currentSearches,
  saveSearches,
  searchChange,
} from "@waslaeuftin/hooks/useSavedSearches";
import {
  readPreference,
  subscribePreferences,
  writePreferences,
} from "@waslaeuftin/hooks/useStoredPreference";

const GENRES = "waslaeuftin_favorite_genres";
const LANGUAGE = "waslaeuftin_language";
const VIEW = "waslaeuftin_view";
const account = "account";

// Two browsers with their own storage and one account between them.
type Browser = Map<string, string>;
let values: Browser;
let laptop: Browser;
let phone: Browser;
let stored: unknown;
let refused: string | null;

const globals = ["localStorage", "window"] as const;
const originals = globals.map((name) =>
  Object.getOwnPropertyDescriptor(globalThis, name),
);
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === refused) throw new Error("QuotaExceededError");
      values.set(key, value);
    },
    removeItem: (key: string) => values.delete(key),
  },
});
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: globalThis,
});
afterAll(() => {
  globals.forEach((name, index) => {
    const original = originals[index];
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
});
beforeEach(() => {
  laptop = new Map();
  phone = new Map();
  values = laptop;
  stored = null;
  refused = null;
});

const on = (browser: Browser, edit: () => void) => {
  values = browser;
  edit();
};
test("search sync preserves local delivery, merges duplicates and ignores late responses", async () => {
  const id = crypto.randomUUID();
  const local = {
    id: crypto.randomUUID(),
    title: "Metropolis",
    cinemaIds: [7],
    cinemas: ["Cubix"],
    selectedTags: [],
    timeWindow: "all" as const,
    frequency: "daily" as const,
    seen: [17],
  };
  saveSearches(() => [local]);
  connectSearches(id);
  const sent = searchChange()!;
  expect(sent.body.add[0]).not.toHaveProperty("frequency");
  expect(sent.body.add[0]).not.toHaveProperty("seen");
  const duplicate = { ...local, id: crypto.randomUUID(), title: "metropolis" };
  const imported = { ...local, id: crypto.randomUUID(), title: "Nosferatu" };
  await applySearches(sent.raw, [duplicate, imported]);
  expect(currentSearches()[0]).toEqual(local);
  expect(currentSearches()[1]).toMatchObject({ frequency: "off", seen: [] });
  const pending = searchChange()!;
  expect(pending.body.add).toEqual([]);
  saveSearches((current) => current.slice(1));
  await applySearches(pending.raw, [duplicate, imported]);
  expect(searchChange()?.body.remove).toEqual([duplicate.id]);
  const last = searchChange()!;
  connectSearches(null);
  await applySearches(last.raw, []);
  expect(currentSearches().map((s) => s.id)).toEqual([imported.id]);
  expect(searchChange()).toBeNull();
});
/** The request as the server sees it: serialized, validated and merged. */
const send = (sent: ReturnType<typeof readPreferenceChange>) => {
  const body = JSON.parse(JSON.stringify(sent)) as unknown;
  stored = mergePreferences(stored, preferenceChange.parse(body));
  return JSON.parse(JSON.stringify(stored)) as unknown;
};
const sync = (browser: Browser, during?: () => void) =>
  on(browser, () => {
    const sent = readPreferenceChange(account);
    const remote = send(sent);
    during?.();
    applyPreferences(account, sent, remote);
  });
const genres = (list: string[]) =>
  writePreferences({ [GENRES]: JSON.stringify(list) });
const readGenres = () => JSON.parse(readPreference(GENRES) ?? "[]") as string[];
const radii = () =>
  Object.fromEntries(readSavedAreas().areas.map((a) => [a.name, a.radiusKm]));

const home = {
  name: "Zuhause",
  cityName: "Berlin",
  latitude: 52.52,
  longitude: 13.4,
  radiusKm: 10,
};
const work = { ...home, name: "Arbeit", radiusKm: 30 };
const eins = { id: 1, name: "Kino Eins" };
const zwei = { id: 2, name: "Kino Zwei" };

test("the first sync unites both browsers and keeps the account's value in a conflict", () => {
  on(laptop, () => {
    addArea(home);
    togglePin(eins);
    genres(["Drama"]);
    writePreferences({ [LANGUAGE]: "ov" });
  });
  on(phone, () => {
    addArea(work);
    addArea({ ...home, radiusKm: 50 });
    // Same name in another city: a different area.
    addArea({ ...home, cityName: "Karlsruhe", latitude: 49, longitude: 8.4 });
    toggleExclusion(eins);
    togglePin(zwei);
    genres(["Komödie"]);
    writePreferences({ [LANGUAGE]: "de", [VIEW]: "times" });
  });
  sync(laptop);
  sync(phone);
  sync(laptop);
  for (const browser of [laptop, phone])
    on(browser, () => {
      expect(
        readSavedAreas().areas.map((a) => [a.name, a.cityName, a.radiusKm]),
      ).toEqual([
        ["Zuhause", "Berlin", 10],
        ["Arbeit", "Berlin", 30],
        ["Zuhause", "Karlsruhe", 10],
      ]);
      expect(readCinemaChoices()).toEqual({
        pins: [eins, zwei],
        exclusions: [],
      });
      expect(readGenres()).toEqual(["Drama", "Komödie"]);
      expect(readPreference(LANGUAGE)).toBe("ov");
      expect(readPreference(VIEW)).toBe("times");
    });
  // The selected area stays each browser's own, whatever its local ID.
  on(laptop, () => expect(readSavedAreas().activeId).toBe(1));
  on(phone, () => {
    const { areas, activeId } = readSavedAreas();
    expect(areas.find((a) => a.id === activeId)?.cityName).toBe("Karlsruhe");
  });
});

test("later removals and edits to different fields all survive", () => {
  on(laptop, () => {
    addArea(home);
    addArea(work);
    togglePin(eins);
    genres(["Drama", "Krimi"]);
  });
  sync(laptop);
  sync(phone);

  on(laptop, () => {
    removeArea(readSavedAreas().areas.find((a) => a.name === "Arbeit")!.id);
    genres(["Krimi"]);
    writePreferences({ [LANGUAGE]: "omu" });
  });
  on(phone, () => {
    setAreaRadius(1, 45);
    toggleExclusion(eins);
    genres(["Drama", "Krimi", "Horror"]);
    writePreferences({ [VIEW]: "times" });
  });
  sync(laptop);
  sync(phone);
  sync(laptop);
  for (const browser of [laptop, phone])
    on(browser, () => {
      expect(radii()).toEqual({ Zuhause: 45 });
      expect(readCinemaChoices()).toEqual({ pins: [], exclusions: [eins] });
      expect(readGenres()).toEqual(["Krimi", "Horror"]);
      expect(readPreference(LANGUAGE)).toBe("omu");
      expect(readPreference(VIEW)).toBe("times");
      expect(readPreferenceChange(account)).toEqual({
        initial: false,
        areas: { set: [], remove: [] },
        cinemas: { set: [], remove: [] },
        genres: { set: [], remove: [] },
        values: {},
      });
    });
});

test("edits made while a request runs are kept and sent next", () => {
  on(phone, () => genres(["Horror"]));
  sync(phone);
  on(laptop, () => {
    addArea(home);
    genres(["Drama"]);
  });
  const expectBoth = (radius: number, list: string[]) => {
    on(laptop, () => {
      expect(radii()).toEqual({ Zuhause: radius });
      expect(readGenres()).toEqual(list);
    });
    sync(laptop);
    sync(phone);
    on(phone, () => {
      expect(radii()).toEqual({ Zuhause: radius });
      expect(readGenres()).toEqual(list);
    });
  };
  // During the first sync: "Drama" was already sent, then replaced.
  sync(laptop, () => {
    setAreaRadius(1, 40);
    genres(["Krimi"]);
  });
  expectBoth(40, ["Horror", "Krimi"]);
  // During a later one, while the phone's edit arrives.
  on(phone, () => genres(["Horror", "Krimi", "Komödie"]));
  sync(phone);
  sync(laptop, () => {
    setAreaRadius(1, 60);
    genres(["Krimi"]);
  });
  expectBoth(60, ["Krimi", "Komödie"]);
});

test("only local edits are announced; remote ones just refresh the hooks", () => {
  let edits = 0;
  let refreshes = 0;
  const count = () => void edits++;
  globalThis.addEventListener("preference-edit", count);
  const unsubscribe = subscribePreferences(() => void refreshes++);
  on(laptop, () => addArea(home));
  on(laptop, () => togglePin(eins));
  expect([edits, refreshes]).toEqual([2, 2]);
  on(laptop, () => selectArea(null));
  expect([edits, refreshes]).toEqual([2, 3]);
  sync(laptop);
  sync(phone);
  expect([edits, refreshes]).toEqual([2, 5]);
  globalThis.removeEventListener("preference-edit", count);
  unsubscribe();
});

test("only known preferences leave the browser", () => {
  on(laptop, () => {
    addArea(home);
    writePreferences({
      [LANGUAGE]: "klingon",
      waslaeuftin_saved_searches: '[{"endpoint":"https://push.example"}]',
      "kinoabend:voter": "secret",
    });
    expect(readPreferenceChange(account)).toEqual({
      initial: true,
      areas: { set: [home], remove: [] },
      cinemas: { set: [], remove: [] },
      genres: { set: [], remove: [] },
      values: {},
    });
  });
});

test("damaged lists, invalid replies and full storage never delete anything", () => {
  on(laptop, () => {
    addArea(home);
    togglePin(eins);
    genres(["Drama"]);
  });
  sync(laptop);
  on(laptop, () => {
    values.set(GENRES, "{");
    values.delete("waslaeuftin_areas");
    values.delete("waslaeuftin_pinned_cinemas");
  });
  sync(laptop);
  on(laptop, () => {
    expect(readGenres()).toEqual(["Drama"]);
    expect(radii()).toEqual({ Zuhause: 10 });
    expect(readCinemaChoices().pins).toEqual([eins]);
    const sent = readPreferenceChange(account);
    expect(() => applyPreferences(account, sent, {})).toThrow();
    expect(readGenres()).toEqual(["Drama"]);
  });

  sync(phone);
  on(phone, () => genres(["Drama", "Horror"]));
  sync(phone);
  refused = GENRES;
  expect(() => sync(laptop)).toThrow("QuotaExceededError");
  refused = null;
  // A baseline that had moved on would now report "Horror" as removed.
  on(laptop, () =>
    expect(readPreferenceChange(account).genres.remove).toEqual([]),
  );
  sync(laptop);
  on(laptop, () => expect(readGenres()).toEqual(["Drama", "Horror"]));
});

test("another account or a new opt-in starts with a union again", () => {
  on(laptop, () => genres(["Drama"]));
  sync(laptop);
  on(laptop, () => {
    expect(readPreferenceChange("other").initial).toBe(true);
    const sent = readPreferenceChange(account);
    clearPreferenceSync();
    // A late reply must not turn sync back on.
    applyPreferences(account, sent, send(sent));
    genres([]);
    expect(readPreferenceChange(account).initial).toBe(true);
  });
  sync(laptop);
  on(laptop, () => expect(readGenres()).toEqual(["Drama"]));
});

test("a merge over the limit fails instead of dropping entries", () => {
  const set = (offset: number) => ({
    initial: true,
    areas: { set: [], remove: [] },
    cinemas: { set: [], remove: [] },
    genres: {
      set: Array.from({ length: 60 }, (_, i) => `Genre ${offset + i}`),
      remove: [],
    },
    values: {},
  });
  const first = mergePreferences(null, set(0));
  expect(() => mergePreferences(first, set(60))).toThrow();
});
