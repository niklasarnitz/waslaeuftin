import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { renderToStaticMarkup } from "react-dom/server";

import {
  addArea,
  readSavedAreas,
  removeArea,
  SAVED_AREAS_KEY,
  selectArea,
  setAreaRadius,
} from "@waslaeuftin/hooks/useSavedAreas";

const nearbyOptions = mock((_input: unknown, _options: unknown) => ({
  data: undefined,
  isLoading: false,
  isSuccess: false,
  isError: false,
}));
await mock.module("@waslaeuftin/trpc/react", () => ({
  api: {
    cinemas: { getNearbyCinemas: { useQuery: nearbyOptions } },
    cities: { search: { useQuery: () => ({}) } },
  },
}));
await mock.module("next/navigation", () => ({ useRouter: () => ({}) }));
const { NearbyCinemasSection } =
  await import("@waslaeuftin/components/NearbyCinemasSection");
const { SavedAreaPicker } =
  await import("@waslaeuftin/components/SavedAreaPicker");

const values = new Map<string, string>();
let storageFull = false;
const originalStorage = Object.getOwnPropertyDescriptor(
  globalThis,
  "localStorage",
);
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storageFull) throw new Error("QuotaExceededError");
      values.set(key, value);
    },
  },
});
afterAll(() => {
  if (originalStorage)
    Object.defineProperty(globalThis, "localStorage", originalStorage);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

const home = {
  name: "Zuhause",
  cityName: "Berlin",
  latitude: 52.52,
  longitude: 13.4,
  radiusKm: 10,
};
const work = {
  name: "Arbeit",
  cityName: "Karlsruhe",
  latitude: 49.01,
  longitude: 8.4,
  radiusKm: 30,
};

beforeEach(() => {
  storageFull = false;
  values.clear();
});

test("areas are stored with their own radius and the active one is restored", () => {
  addArea(home);
  addArea(work);
  expect(readSavedAreas()).toEqual({
    areas: [
      { ...home, id: 1 },
      { ...work, id: 2 },
    ],
    activeId: 2,
  });
  selectArea(1);
  setAreaRadius(1, 45);
  // Everything a reload needs is in storage, not in module state.
  const stored = JSON.parse(values.get(SAVED_AREAS_KEY)!) as unknown;
  expect(stored).toEqual(readSavedAreas());
  expect(readSavedAreas().activeId).toBe(1);
  expect(readSavedAreas().areas.map((area) => area.radiusKm)).toEqual([45, 30]);
});

test("removing an area only deactivates it when it was active", () => {
  addArea(home);
  addArea(work);
  removeArea(1);
  expect(readSavedAreas().activeId).toBe(2);
  removeArea(2);
  expect(readSavedAreas()).toEqual({ areas: [], activeId: null });
});

test("damaged storage is ignored and invalid entries are dropped", () => {
  for (const raw of ["{", "null", "[]", '{"areas":3}']) {
    values.set(SAVED_AREAS_KEY, raw);
    expect(readSavedAreas()).toEqual({ areas: [], activeId: null });
  }
  values.set(
    SAVED_AREAS_KEY,
    JSON.stringify({
      areas: [
        { ...home, id: 1, latitude: 200 },
        { ...work, id: 2, radiusKm: 9999 },
      ],
      activeId: 1,
    }),
  );
  expect(readSavedAreas()).toEqual({
    areas: [{ ...work, id: 2, radiusKm: 100 }],
    activeId: null,
  });
});

test("areas work for the visit when the browser refuses to store them", () => {
  storageFull = true;
  addArea(home);
  expect(values.size).toBe(0);
  expect(readSavedAreas().activeId).toBe(1);
  storageFull = false;
  removeArea(1);
  expect(values.has(SAVED_AREAS_KEY)).toBe(true);
});

test("server HTML stays anonymous and requests no nearby programme", () => {
  addArea(home);
  const html = renderToStaticMarkup(
    <NuqsTestingAdapter>
      <NearbyCinemasSection />
    </NuqsTestingAdapter>,
  );
  expect(html).toContain("Finde dein Kino");
  expect(html).toContain("Gebiet speichern");
  expect(html).toContain("Kinos in meiner Nähe");
  expect(html).not.toContain("Zuhause");
  expect(nearbyOptions.mock.lastCall?.[1]).toMatchObject({ enabled: false });
});

test("the picker marks the active area and still offers the live location", () => {
  const html = renderToStaticMarkup(
    <SavedAreaPicker
      areas={[
        { ...home, id: 1 },
        { ...work, id: 2 },
      ]}
      activeId={2}
      live={false}
      isLocating={false}
      onSelect={() => {}}
      onUseLocation={() => {}}
      onSaved={() => {}}
    />,
  );
  const pressed = html.match(/<button[^>]*aria-pressed="true".*?<\/button>/g);
  expect(pressed).toHaveLength(1);
  expect(pressed?.[0]).toContain("Arbeit");
  expect(html).toContain("Mein Standort");
});
