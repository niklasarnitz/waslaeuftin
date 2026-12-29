import type { ReactElement } from "react";
import * as React from "react";
import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

// Without a DOM, this stands in for mounted components: it reads the browser
// snapshot and keeps the subscription and state for the test to use.
let mounted = true;
let refused = false;
let subscribe: (listener: () => void) => () => void = () => () => {};
await mock.module("@waslaeuftin/lib/language", () => ({
  useEnglish: () => false,
}));
const { useState: realState, useSyncExternalStore: realStore } = React;
await mock.module("react", () => ({
  ...React,
  useState: ((initial: unknown) =>
    typeof initial === "boolean"
      ? [refused, (next: boolean) => (refused = next)]
      : realState(initial)) as typeof realState,
  useSyncExternalStore: ((onChange, read, readServer) => {
    if (!mounted) return realStore(onChange, read, readServer);
    subscribe = onChange;
    return read();
  }) as typeof realStore,
}));
const {
  clearShortlist,
  MAX_SHORTLIST,
  readShortlist,
  SHORTLIST_KEY,
  toggleShowing,
  useShortlist,
} = await import("@waslaeuftin/hooks/useShortlist");
const { ShortlistButton } =
  await import("@waslaeuftin/components/movie-listing/ShortlistButton");
const { ShowingTimePill } =
  await import("@waslaeuftin/components/movie-listing/ShowingTimePill");
const { ProgrammeNav } = await import("@waslaeuftin/components/ProgrammeNav");

const values = new Map<string, string>();
let storageFull = false;
let storageBlocked = false;
const browser = new EventTarget();
const originals = (["localStorage", "window"] as const).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: browser,
});
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  get: () => {
    if (storageBlocked) throw new Error("SecurityError");
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (storageFull) throw new Error("QuotaExceededError");
        values.set(key, value);
      },
    };
  },
});
afterAll(() => {
  for (const [key, original] of originals) {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const store = (value: unknown) =>
  values.set(SHORTLIST_KEY, JSON.stringify(value));
const full = Array.from({ length: MAX_SHORTLIST }, (_, index) => index + 1);
const future = "2099-12-27T19:00:00Z";
const past = "2020-12-27T19:00:00Z";
const pill = (id: number, dateTime = future, compact = false) =>
  renderToStaticMarkup(
    <ShowingTimePill
      compact={compact}
      showing={{ id, dateTime, timeZone: "Europe/Berlin" }}
      movieName="Dune"
      cinemaName="Kino Mitte"
    />,
  );
const click = (showingId: number, dateTime = future) => {
  const { props } = ShortlistButton({
    showingId,
    dateTime,
    description: "Dune",
  }) as ReactElement<{ children: [ReactElement<{ onClick: () => void }>] }>;
  props.children[0].props.onClick();
};

beforeEach(() => {
  mounted = true;
  refused = false;
  storageFull = false;
  storageBlocked = false;
  // A successful write drops whatever an earlier test could not store.
  clearShortlist();
  values.clear();
});

test("showings are toggled, stored and cleared", () => {
  expect(toggleShowing(7)).toBe(true);
  toggleShowing(3);
  expect(useShortlist()).toEqual([7, 3]);
  expect(values.get(SHORTLIST_KEY)).toBe("[7,3]");
  toggleShowing(7);
  expect(useShortlist()).toEqual([3]);
  clearShortlist();
  expect(values.get(SHORTLIST_KEY)).toBe("[]");
  for (const id of [0, -1, 1.5, NaN]) expect(toggleShowing(id)).toBe(false);
  expect(useShortlist()).toEqual([]);
});

test("damaged storage yields at most twelve unique valid IDs", () => {
  for (const raw of ["{", "null", "{}", "3"]) {
    values.set(SHORTLIST_KEY, raw);
    expect(readShortlist()).toEqual([]);
  }
  store([null, "1", 0, 1.5, 1, ...full, 13]);
  expect(readShortlist()).toEqual(full);
});

test("a thirteenth showing is refused until there is room", () => {
  store(full);
  expect(toggleShowing(13)).toBe(false);
  expect(readShortlist()).toEqual(full);
  expect(toggleShowing(1)).toBe(true);
  expect(toggleShowing(13)).toBe(true);
  expect(readShortlist()).toEqual([...full.slice(1), 13]);
});

test("refused writes last for the visit and keep other tabs' changes", () => {
  toggleShowing(1);
  storageFull = true;
  toggleShowing(1);
  toggleShowing(2);
  expect(readShortlist()).toEqual([2]);
  store([1, 3]);
  expect(readShortlist()).toEqual([3, 2]);
  storageFull = false;
  toggleShowing(4);
  expect(values.get(SHORTLIST_KEY)).toBe("[3,2,4]");
});

test("blocked storage still allows selecting and clearing", () => {
  storageBlocked = true;
  toggleShowing(1);
  toggleShowing(2);
  expect(readShortlist()).toEqual([1, 2]);
  clearShortlist();
  expect(readShortlist()).toEqual([]);
});

test("mounted lists hear about changes here and in other tabs", () => {
  useShortlist();
  const listener = mock(() => {});
  const unsubscribe = subscribe(listener);
  expect(readShortlist()).toBe(readShortlist());
  toggleShowing(1);
  store([2]);
  browser.dispatchEvent(new Event("storage"));
  expect(listener).toHaveBeenCalledTimes(2);
  expect(useShortlist()).toEqual([2]);
  unsubscribe();
  toggleShowing(1);
  browser.dispatchEvent(new Event("storage"));
  expect(listener).toHaveBeenCalledTimes(2);
});

test("both layouts keep the toggle inside screening details and omit it for past starts", () => {
  for (const compact of [false, true]) {
    const html = pill(1, future, compact);
    const details = compact
      ? /popover="auto".*?<\/div>/.exec(html)
      : /<\/summary>.*?<\/details>/.exec(html);
    expect(details?.[0]).toMatch(
      /aria-label="Kinoabend: Dune, Kino Mitte, [^"]*27\. Dezember 2099, 20:00 Uhr auswählen" aria-pressed="false"/,
    );
    expect(pill(1, past, compact)).not.toContain("aria-pressed");
  }
  click(1);
  expect(pill(1)).toContain('aria-pressed="true"');
  expect(pill(2)).toContain('aria-pressed="false"');
});

test("a click at the limit explains the refusal until there is room", () => {
  store(full);
  expect(pill(13)).not.toContain('role="alert"');
  click(13);
  expect(readShortlist()).toEqual(full);
  expect(pill(13)).toContain("Höchstens 12 Vorstellungen.");
  toggleShowing(1);
  expect(pill(13)).not.toContain('role="alert"');
  toggleShowing(1);
  expect(pill(13)).not.toContain('role="alert"');
});

test("a screening that starts while the page is open is not added", () => {
  const start = Date.parse(future);
  const realNow = Date.now;
  try {
    Date.now = () => start - 1;
    const { props } = ShortlistButton({
      showingId: 1,
      dateTime: future,
      description: "Dune",
    }) as ReactElement<{ children: [ReactElement<{ onClick: () => void }>] }>;
    Date.now = () => start;
    props.children[0].props.onClick();
  } finally {
    Date.now = realNow;
  }
  expect(readShortlist()).toEqual([]);
});

test("the navigation links to Kinoabend with the count, absent on the server", () => {
  store([1, 2]);
  const nav = () =>
    /<a[^>]*href="\/kinoabend"[^>]*>.*?<\/a>/.exec(
      renderToStaticMarkup(<ProgrammeNav section="Kinoabend" />),
    )?.[0];
  expect(nav()).toContain('aria-current="page"');
  expect(nav()).toContain(">2</span>");
  mounted = false;
  expect(nav()).toContain("Kinoabend");
  expect(nav()).not.toContain("</span>");
  expect(pill(1)).toContain('aria-pressed="false"');
});
