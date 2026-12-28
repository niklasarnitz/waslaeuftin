import type { ReactElement, ReactNode } from "react";
import * as React from "react";
import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

// Run the real effects and event handlers without a DOM. State slots let the
// account screen rerender after its status request, as a mounted screen does.
let slots: unknown[] = [];
let providerSlots: unknown[] | null = null;
let cursor = 0;
let effects: (() => void | (() => void))[] = [];
let cleanups: (() => void)[] = [];
await mock.module("react", () => ({
  ...React,
  useState: ((initial: unknown) => {
    const state = slots;
    const index = cursor++;
    if (!(index in state)) state[index] = initial;
    return [state[index], (value: unknown) => (state[index] = value)];
  }) as typeof React.useState,
  useEffect: ((effect: () => void | (() => void)) => {
    effects.push(effect);
  }) as typeof React.useEffect,
  useSyncExternalStore: ((_subscribe, read) =>
    read()) as typeof React.useSyncExternalStore,
  useContext: (() => ({
    state: "failed",
    preferences: "failed",
    searches: "failed",
    preferenceId: values.get("kino:preference-account") ?? null,
    searchId: searchAccount(),
    authenticationRequired: providerSlots?.[5] ?? false,
    sessionRevision: providerSlots?.[6] ?? null,
  })) as typeof React.useContext,
}));
await mock.module("@waslaeuftin/lib/language", () => ({
  useEnglish: () => true,
}));
await mock.module("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: () => Promise.resolve({ id: "credential" }),
  startRegistration: () => Promise.resolve({ id: "credential" }),
}));
const { AccountSyncProvider, accountSessionChanged, connectPreferences } =
  await import("@waslaeuftin/components/AccountSync");
const { CinemaAccount } = await import("@waslaeuftin/components/CinemaAccount");
const { readWatchlist, WATCHLIST_KEY, toggleSavedMovie } =
  await import("@waslaeuftin/hooks/useWatchlist");
const { applyPreferences, readPreferenceChange } =
  await import("@waslaeuftin/hooks/accountPreferences");
const { connectSearches, searchAccount, searchChange, searchStorageKey } =
  await import("@waslaeuftin/hooks/useSavedSearches");

const values = new Map<string, string>();
const browser = Object.assign(new EventTarget(), {
  confirm: (): boolean => true,
});
const doc = Object.assign(new EventTarget(), { hidden: false });
const originals = ["window", "document", "navigator", "localStorage"].map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
Object.defineProperties(globalThis, {
  window: { configurable: true, value: browser },
  document: { configurable: true, value: doc },
  navigator: { configurable: true, value: {} },
  localStorage: {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  },
});
afterAll(() => {
  for (const [key, original] of originals) {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  }
});
// The web fetch contract is sufficient here; Bun also adds a preconnect method.
const fetchTarget: {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
} = globalThis;
const api = spyOn(fetchTarget, "fetch");
afterAll(() => api.mockRestore());
const intervals: (() => void)[] = [];
const timer = spyOn(globalThis, "setInterval").mockImplementation(((
  callback: () => void,
) => {
  intervals.push(callback);
  return 0;
}) as typeof setInterval);
afterAll(() => timer.mockRestore());
afterEach(() => {
  cleanups.forEach((cleanup) => cleanup());
  cleanups = [];
});
const accountId = crypto.randomUUID();
const removedSearch = crypto.randomUUID();
const movie = { movieId: 1, name: "Dune", tmdbId: 438631 };
const remotePreferences = {
  areas: [],
  cinemas: [],
  genres: ["Drama"],
  values: { language: "de" },
};
const status = (id: string | null) => ({
  accountId: id,
  count: 1,
  hasRecovery: false,
  pollSync: false,
});
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function runEffects() {
  const pending = effects;
  effects = [];
  for (const effect of pending) {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  }
}
function mountProvider() {
  const screenSlots = slots;
  slots = [];
  cursor = 0;
  AccountSyncProvider({ children: null });
  providerSlots = slots;
  runEffects();
  slots = screenSlots;
  cursor = 0;
}
function renderScreen() {
  cursor = 0;
  const screen = CinemaAccount();
  // Only mount effects are needed; subsequent calls model state rerenders.
  effects = [];
  return screen;
}
async function mountScreen() {
  cursor = 0;
  CinemaAccount();
  runEffects();
  await flush();
  return renderScreen();
}
function label(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(label).join("");
  if (React.isValidElement<{ children?: ReactNode }>(node))
    return label(node.props.children);
  return "";
}
function findButton(
  node: ReactNode,
  text: string,
): ReactElement<{ onClick: () => Promise<void> }> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child, text);
      if (found) return found;
    }
  } else if (React.isValidElement<{ children?: ReactNode }>(node)) {
    if (node.type === "button" && label(node.props.children) === text)
      return node as ReactElement<{ onClick: () => Promise<void> }>;
    return findButton(node.props.children, text);
  }
}
async function click(screen: ReactNode, text: string) {
  const button = findButton(screen, text);
  expect(button).toBeDefined();
  await button!.props.onClick();
  await flush();
}
function pendingChanges() {
  return {
    movies: readWatchlist().account,
    preferences: readPreferenceChange(accountId),
    searches: searchChange()?.body,
  };
}
beforeEach(() => {
  slots = [];
  providerSlots = null;
  intervals.length = 0;
  cursor = 0;
  effects = [];
  values.clear();
  api.mockReset();
  values.set(
    WATCHLIST_KEY,
    JSON.stringify({
      movies: [movie],
      account: { connectionId: accountId, add: [1], remove: [2] },
    }),
  );
  connectPreferences(accountId);
  applyPreferences(
    accountId,
    readPreferenceChange(accountId),
    remotePreferences,
  );
  // Both a removal and a scalar update require the old preference baseline.
  values.set("waslaeuftin_favorite_genres", "[]");
  values.set("waslaeuftin_language", "en");
  values.set(
    searchStorageKey,
    JSON.stringify({
      accountId,
      searches: [],
      ids: {},
      remove: [removedSearch],
    }),
  );
});

test("401 keeps movie/search removals and the preference baseline queued for retry", async () => {
  const before = pendingChanges();
  expect(before.preferences).toMatchObject({
    initial: false,
    genres: { remove: ["Drama"] },
    values: { language: "en" },
  });
  api.mockResolvedValue(new Response(null, { status: 401 }));
  AccountSyncProvider({ children: null });
  runEffects();
  await flush();
  expect(pendingChanges()).toEqual(before);
  expect(slots[0]).toBe("failed");
  expect(slots[1]).toBe("failed");
  expect(slots[3]).toBe("failed");
  const calls = api.mock.calls.length;
  browser.dispatchEvent(new Event("online"));
  doc.dispatchEvent(new Event("visibilitychange"));
  intervals.forEach((tick) => tick());
  for (const event of ["account-edit", "preference-edit", "search-edit"])
    browser.dispatchEvent(new Event(event));
  await flush();
  expect(api.mock.calls.length).toBe(calls);
  expect(slots[5]).toBe(true);
  expect(pendingChanges()).toEqual(before);

  // A valid session retries the original operations, rather than rebuilding
  // a union that would restore the deleted movie, genre or saved search.
  api.mockImplementation(async (_url, options) => {
    const body = JSON.parse(String(options?.body)) as { action: string };
    return Response.json(
      body.action === "sync"
        ? { movies: [movie], unavailable: [] }
        : body.action === "searches"
          ? []
          : { ...remotePreferences, genres: [], values: { language: "en" } },
    );
  });
  accountSessionChanged(accountId);
  await flush();
  const retried = api.mock.calls
    .slice(-3)
    .map(([, options]) => JSON.parse(String(options?.body)) as unknown);
  expect(retried).toEqual(
    expect.arrayContaining([
      { action: "sync", accountId, add: [1], remove: [2] },
      { action: "preferences", accountId, change: before.preferences },
      before.searches,
    ]),
  );
  expect(readWatchlist().account).toEqual({
    connectionId: accountId,
    add: [],
    remove: [],
  });
  expect(readPreferenceChange(accountId)).toMatchObject({
    initial: false,
    genres: { set: [], remove: [] },
    values: {},
  });
  expect(searchChange()?.body.remove).toEqual([]);
});

test("same-account passkey login preserves all pending changes and wakes sync", async () => {
  const before = pendingChanges();
  api.mockImplementation(async (_url, options) => {
    const body = JSON.parse(String(options?.body)) as { action: string };
    return Response.json(
      body.action === "status"
        ? status(null)
        : body.action === "verify"
          ? status(accountId)
          : {},
    );
  });
  const events: string[] = [];
  const record = (event: Event) => void events.push(event.type);
  for (const event of ["account-edit", "preference-edit", "search-edit"])
    browser.addEventListener(event, record);
  try {
    await click(await mountScreen(), "Sign in with a passkey");
    expect(pendingChanges()).toEqual(before);
    expect(events).toEqual(
      expect.arrayContaining([
        "account-edit",
        "preference-edit",
        "search-edit",
      ]),
    );
  } finally {
    for (const event of ["account-edit", "preference-edit", "search-edit"])
      browser.removeEventListener(event, record);
  }
});

test("a mounted signed-in screen exposes login on 401 and ignores a stale 401 after login", async () => {
  let authenticated = false;
  let release!: (response: Response) => void;
  let held = false;
  api.mockImplementation(async (_url, options) => {
    const body = JSON.parse(String(options?.body)) as { action: string };
    if (body.action === "status") return Response.json(status(accountId));
    if (body.action === "options") return Response.json({});
    if (body.action === "verify") {
      authenticated = true;
      return Response.json(status(accountId));
    }
    if (body.action === "preferences" && !held) {
      held = true;
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    }
    if (!authenticated) return new Response(null, { status: 401 });
    return Response.json(
      body.action === "sync"
        ? { movies: [movie], unavailable: [] }
        : body.action === "searches"
          ? []
          : { ...remotePreferences, genres: [], values: { language: "en" } },
    );
  });
  const screen = await mountScreen();
  expect(label(screen)).toContain("Signed in with a passkey");
  expect(findButton(screen, "Sign in with a passkey")).toBeUndefined();
  const before = pendingChanges();
  mountProvider();
  await flush();
  expect(pendingChanges()).toEqual(before);
  const expired = renderScreen();
  expect(label(expired)).not.toContain("Signed in with a passkey");
  expect(findButton(expired, "Sign in with a passkey")).toBeDefined();
  await click(expired, "Sign in with a passkey");
  expect(providerSlots?.[5]).toBe(false);
  release(new Response(null, { status: 401 }));
  await flush();
  expect(providerSlots?.[5]).toBe(false);
  expect(label(renderScreen())).toContain("Signed in with a passkey");
  expect(readWatchlist().account).toEqual({
    connectionId: accountId,
    add: [],
    remove: [],
  });
  expect(searchChange()?.body.remove).toEqual([]);
  expect(readPreferenceChange(accountId)).toMatchObject({
    initial: false,
    genres: { remove: [] },
    values: {},
  });
});

test("a verified sign-in in another tab resumes paused queues through storage", async () => {
  api.mockResolvedValue(new Response(null, { status: 401 }));
  mountProvider();
  await flush();
  expect(providerSlots?.[5]).toBe(true);
  const before = pendingChanges();
  api.mockResolvedValue(new Response(null, { status: 503 }));
  const calls = api.mock.calls.length;
  values.set(
    "kino:account-session",
    JSON.stringify({ accountId, revision: crypto.randomUUID() }),
  );
  browser.dispatchEvent(
    Object.assign(new Event("storage"), { key: "kino:account-session" }),
  );
  await flush();
  expect(providerSlots?.[5]).toBe(false);
  expect(api.mock.calls.length).toBe(calls + 3);
  expect(providerSlots?.[6]).toBe(values.get("kino:account-session"));
  expect(pendingChanges()).toEqual(before);
});

test("another tab signing into a different account disconnects rather than transferring queues", async () => {
  api.mockResolvedValue(new Response(null, { status: 401 }));
  mountProvider();
  await flush();
  const calls = api.mock.calls.length;
  values.set(
    "kino:account-session",
    JSON.stringify({
      accountId: crypto.randomUUID(),
      revision: crypto.randomUUID(),
    }),
  );
  browser.dispatchEvent(
    Object.assign(new Event("storage"), { key: "kino:account-session" }),
  );
  await flush();
  expect(api.mock.calls.length).toBe(calls);
  expect(readWatchlist().account).toBeUndefined();
  expect(searchAccount()).toBeNull();
  expect(values.has("kino:preference-account")).toBe(false);
  expect(readWatchlist().movies).toEqual([movie]);
});

test("a different authenticated account drops old queues without auto-connecting local data", async () => {
  const other = crypto.randomUUID();
  api.mockImplementation(async (_url, options) => {
    const body = JSON.parse(String(options?.body)) as { action: string };
    return Response.json(
      body.action === "status"
        ? status(null)
        : body.action === "verify"
          ? status(other)
          : {},
    );
  });
  await click(await mountScreen(), "Sign in with a passkey");
  expect(readWatchlist().account).toBeUndefined();
  expect(readWatchlist().movies).toEqual([movie]);
  expect(searchAccount()).toBeNull();
  expect(values.has("kino:preference-account")).toBe(false);
  expect(readPreferenceChange(accountId).initial).toBe(true);
});

test("explicit logout still disconnects queues but keeps local films and preferences", async () => {
  api.mockImplementation(async (_url, options) => {
    const body = JSON.parse(String(options?.body)) as { action: string };
    return Response.json(status(body.action === "status" ? accountId : null));
  });
  await click(await mountScreen(), "Sign out");
  expect(readWatchlist().account).toBeUndefined();
  expect(searchAccount()).toBeNull();
  expect(values.has("kino:preference-account")).toBe(false);
  expect(readWatchlist().movies).toEqual([movie]);
  expect(values.get("waslaeuftin_language")).toBe("en");
});

test("cancelling explicit logout retains queued removals without sending logout", async () => {
  const before = pendingChanges();
  api.mockResolvedValue(Response.json(status(accountId)));
  const confirm = spyOn(browser, "confirm").mockReturnValue(false);
  try {
    await click(await mountScreen(), "Sign out");
    expect(pendingChanges()).toEqual(before);
    expect(api).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
  } finally {
    confirm.mockRestore();
  }
});

test("stopping movie sync deliberately clears its queue but not other sync settings", async () => {
  const before = pendingChanges();
  api.mockResolvedValue(Response.json(status(accountId)));
  await click(await mountScreen(), "Stop syncing");
  expect(readWatchlist().account).toBeUndefined();
  expect(readWatchlist().movies).toEqual([movie]);
  expect(readPreferenceChange(accountId)).toEqual(before.preferences);
  expect(searchChange()?.body).toEqual(before.searches);
});

test("a changed movie snapshot is retried before any stale response is applied", async () => {
  connectPreferences(null);
  connectSearches(null);
  let release!: (response: Response) => void;
  api.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
  );
  api.mockResolvedValue(Response.json({ movies: [], unavailable: [] }));
  AccountSyncProvider({ children: null });
  runEffects();
  toggleSavedMovie(movie);
  release(Response.json({ movies: [movie], unavailable: [] }));
  await flush();
  expect(api).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(api.mock.calls[1]?.[1]?.body))).toMatchObject({
    action: "sync",
    accountId,
    add: [],
    remove: [2, 1],
  });
  expect(readWatchlist().movies).toEqual([]);
  expect(readWatchlist().account).toEqual({
    connectionId: accountId,
    add: [],
    remove: [],
  });
});
