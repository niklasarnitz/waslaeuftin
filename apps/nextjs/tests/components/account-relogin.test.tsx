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

import type { SavedSearch } from "@waslaeuftin/hooks/useSavedSearches";

// The repository has no DOM library. These are only the host nodes React DOM
// writes to; rendering, state, effects, context and click handling are React's.
class HostNode extends EventTarget {
  childNodes: HostNode[] = [];
  parentNode: HostNode | null = null;
  attributes = new Map<string, string>();
  style = {};
  nodeValue = "";
  value = "";
  namespaceURI = "http://www.w3.org/1999/xhtml";
  constructor(
    readonly nodeName: string,
    readonly nodeType = 1,
  ) {
    super();
  }
  get tagName() {
    return this.nodeName;
  }
  get ownerDocument() {
    return doc;
  }
  get firstChild(): HostNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): HostNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  get textContent(): string {
    return this.nodeType === 3
      ? this.nodeValue
      : this.childNodes.map((child) => child.textContent).join("");
  }
  set textContent(text: string) {
    this.childNodes = [];
    if (text) this.appendChild(doc.createTextNode(text));
  }
  insertBefore(child: HostNode, before: HostNode | null) {
    child.parentNode?.removeChild(child);
    const index = before ? this.childNodes.indexOf(before) : -1;
    this.childNodes.splice(
      index < 0 ? this.childNodes.length : index,
      0,
      child,
    );
    child.parentNode = this;
    return child;
  }
  appendChild(child: HostNode) {
    return this.insertBefore(child, null);
  }
  removeChild(child: HostNode) {
    this.childNodes = this.childNodes.filter((node) => node !== child);
    child.parentNode = null;
    return child;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  find(tag: string, text = ""): HostNode | undefined {
    if (this.nodeName === tag && this.textContent.includes(text)) return this;
    for (const child of this.childNodes) {
      const found = child.find(tag, text);
      if (found) return found;
    }
  }
}
const browser = Object.assign(new EventTarget(), {
  confirm: (): boolean => true,
  HTMLIFrameElement: class {},
});
const doc = Object.assign(new EventTarget(), {
  nodeType: 9,
  hidden: false,
  activeElement: null,
  defaultView: browser,
  createElement: (tag: string) => new HostNode(tag),
  createElementNS: (_namespace: string, tag: string) => new HostNode(tag),
  createTextNode: (text: string) =>
    Object.assign(new HostNode("#text", 3), { nodeValue: text }),
});
Object.assign(browser, { document: doc });

const values = new Map<string, string>();
const globals = {
  window: browser,
  document: doc,
  navigator: { userAgent: "" },
  localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  },
  IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, { configurable: true, value });
afterAll(() => {
  for (const [key, original] of originals) {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  }
});

let confirmPasskey = () => Promise.resolve({ id: "credential" });
await mock.module("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: () => confirmPasskey(),
  startRegistration: () => confirmPasskey(),
}));
const { createRoot } = await import("react-dom/client");
const { EnglishContext } = await import("@waslaeuftin/lib/language");
const { AccountSyncProvider, connectPreferences } =
  await import("@waslaeuftin/components/AccountSync");
const { CinemaAccount } = await import("@waslaeuftin/components/CinemaAccount");
const { readWatchlist, WATCHLIST_KEY, toggleSavedMovie } =
  await import("@waslaeuftin/hooks/useWatchlist");
const { applyPreferences, readPreferenceChange } =
  await import("@waslaeuftin/hooks/accountPreferences");
const {
  connectSearches,
  saveSearches,
  searchAccount,
  searchChange,
  searchStorageKey,
} = await import("@waslaeuftin/hooks/useSavedSearches");

const accountId = crypto.randomUUID();
const otherId = crypto.randomUUID();
const removedSearch = crypto.randomUUID();
const movie = { movieId: 1, name: "Dune", tmdbId: 438631 };
const remotePreferences = {
  areas: [],
  cinemas: [],
  genres: ["Drama"],
  values: { language: "de" },
};
const sessionKey = "kino:account-session";

type Body = { action: string; accountId?: string; purpose?: string };
/** Follows the session rules of `/api/account`. */
const server = {
  /** The account of the session cookie. */
  cookie: null as string | null,
  /** The account whose passkey the user confirms. */
  passkey: accountId,
  searches: [] as Pick<SavedSearch, "id">[],
  /** Answers instead of the rules below unless it returns nothing. */
  intercept: (
    _body: Body,
  ): Promise<Response | undefined> | Response | undefined => undefined,
  handle(body: Body): Response {
    const reply = (status: number) => new Response(null, { status });
    const status = () =>
      Response.json({
        accountId: this.cookie,
        count: 1,
        hasRecovery: false,
        pollSync: false,
      });
    switch (body.action) {
      case "status":
        return status();
      case "logout":
        this.cookie = null;
        return status();
      case "options":
        return this.cookie ? reply(409) : Response.json({});
      case "verify":
        if (this.cookie) return reply(409);
        this.cookie = this.passkey;
        return status();
    }
    if (!this.cookie || this.cookie !== body.accountId) return reply(401);
    return Response.json(
      body.action === "sync"
        ? { movies: [movie], unavailable: [] }
        : body.action === "searches"
          ? this.searches
          : { ...remotePreferences, genres: [], values: { language: "en" } },
    );
  },
};
const calls: Body[] = [];
const syncCalls = () =>
  calls.filter((c) => ["sync", "preferences", "searches"].includes(c.action));
// The web fetch contract is sufficient here; Bun also adds a preconnect method.
const fetchTarget: {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
} = globalThis;
const api = spyOn(fetchTarget, "fetch").mockImplementation(
  async (_url, options) => {
    const body = JSON.parse(String(options?.body)) as Body;
    calls.push(body);
    return (await server.intercept(body)) ?? server.handle(body);
  },
);
afterAll(() => api.mockRestore());
/** The server accepts the sign-in and sets its cookie; the reply is lost. */
function loseSignInResponse({ offlineAfterwards = false } = {}) {
  let offline = false;
  server.intercept = (body) => {
    if (offline) throw new TypeError("Failed to fetch");
    if (body.action !== "verify") return;
    server.handle(body);
    offline = offlineAfterwards;
    throw new TypeError("Failed to fetch");
  };
}

const intervals: (() => void)[] = [];
const timer = spyOn(globalThis, "setInterval").mockImplementation(((
  callback: () => void,
) => {
  intervals.push(callback);
  return 0;
}) as typeof setInterval);
afterAll(() => timer.mockRestore());

/** Runs `change` and everything it triggers, including requests. */
const settle = (change: () => void = () => undefined) =>
  React.act(async () => {
    change();
    for (let i = 0; i < 5; i++)
      await new Promise<void>((resolve) => setImmediate(resolve));
  });
let unmount: (() => void) | undefined;
async function mount() {
  const container = new HostNode("div");
  const root = createRoot(container as unknown as Element);
  unmount = () => React.act(() => root.unmount());
  await settle(() =>
    root.render(
      <EnglishContext.Provider value={true}>
        <AccountSyncProvider>
          <CinemaAccount />
        </AccountSyncProvider>
      </EnglishContext.Provider>,
    ),
  );
  const fire = (type: string, target: HostNode | undefined) => {
    expect(target).toBeDefined();
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: target });
    return settle(() => void container.dispatchEvent(event));
  };
  return {
    text: () => container.textContent,
    button: (text: string) => container.find("button", text),
    click: (text: string) => fire("click", container.find("button", text)),
    async recover(code: string) {
      const input = container.find("input")!;
      input.value = code;
      await fire("input", input);
      await fire("submit", container.find("form"));
    },
  };
}
/** Only browser storage and the session cookie survive a reload. */
function reload() {
  unmount?.();
  calls.length = 0;
  server.intercept = () => undefined;
  return mount();
}
type Screen = Awaited<ReturnType<typeof mount>>;
function expectSignedIn(screen: Screen) {
  expect(screen.text()).toContain("Signed in with a passkey");
  expect(screen.text()).not.toContain("Passkey not confirmed");
  expect(screen.button("Sign out")).toBeDefined();
  expect(screen.button("Sign in with a passkey")).toBeUndefined();
}
function expectExpired(screen: Screen) {
  expect(screen.text()).toContain("Your session expired");
  expect(screen.button("Sign in with a passkey")).toBeDefined();
  expect(screen.button("Sign out")).toBeUndefined();
}
/** What another tab's session change looks like in this tab. */
const otherTabSession = (id: string | null) =>
  settle(() => {
    values.set(
      sessionKey,
      JSON.stringify({ accountId: id, revision: crypto.randomUUID() }),
    );
    browser.dispatchEvent(
      Object.assign(new Event("storage"), { key: sessionKey }),
    );
  });

function pendingChanges() {
  return {
    movies: readWatchlist().account,
    preferences: readPreferenceChange(accountId),
    searches: searchChange()?.body,
  };
}
/** The original edits, not a union that would restore what was removed. */
function expectSent(pending: ReturnType<typeof pendingChanges>) {
  expect(syncCalls()).toEqual(
    expect.arrayContaining([
      { action: "sync", accountId, add: [1], remove: [2] },
      { action: "preferences", accountId, change: pending.preferences },
      pending.searches,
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
}
function expectDisconnected() {
  expect(readWatchlist().account).toBeUndefined();
  expect(searchAccount()).toBeNull();
  expect(values.has("kino:preference-account")).toBe(false);
  // Local data stays in this browser.
  expect(readWatchlist().movies).toEqual([movie]);
  expect(values.get("waslaeuftin_language")).toBe("en");
}

beforeEach(() => {
  values.clear();
  calls.length = 0;
  intervals.length = 0;
  server.cookie = null;
  server.passkey = accountId;
  server.searches = [];
  server.intercept = () => undefined;
  confirmPasskey = () => Promise.resolve({ id: "credential" });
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
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

test("401 pauses every queue unchanged until a sign-in retries the original edits", async () => {
  const before = pendingChanges();
  expect(before.preferences).toMatchObject({
    initial: false,
    genres: { remove: ["Drama"] },
    values: { language: "en" },
  });
  const screen = await mount();
  expectExpired(screen);
  expect(pendingChanges()).toEqual(before);
  const sent = syncCalls().length;
  expect(sent).toBeGreaterThan(0);
  await settle(() => {
    browser.dispatchEvent(new Event("online"));
    doc.dispatchEvent(new Event("visibilitychange"));
    intervals.forEach((tick) => tick());
    for (const event of ["account-edit", "preference-edit", "search-edit"])
      browser.dispatchEvent(new Event(event));
  });
  expect(syncCalls()).toHaveLength(sent);
  expect(pendingChanges()).toEqual(before);

  calls.length = 0;
  await screen.click("Sign in with a passkey");
  expectSignedIn(screen);
  expect(screen.text()).toContain("Automatic sync enabled");
  expectSent(before);
});

test("a mounted signed-in screen exposes login on 401 and ignores a stale 401 after login", async () => {
  server.cookie = accountId;
  const before = pendingChanges();
  // Keep the queues idle until the signed-in screen is shown.
  doc.hidden = true;
  const screen = await mount();
  doc.hidden = false;
  expectSignedIn(screen);
  expect(syncCalls()).toEqual([]);

  server.cookie = null;
  let release!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => (release = resolve));
  let holding = false;
  server.intercept = ({ action }) => {
    if (action !== "preferences" || holding) return;
    holding = true;
    return held;
  };
  await settle(() => doc.dispatchEvent(new Event("visibilitychange")));
  expectExpired(screen);
  expect(pendingChanges()).toEqual(before);

  await screen.click("Sign in with a passkey");
  expectSignedIn(screen);
  await settle(() => release(new Response(null, { status: 401 })));
  expectSignedIn(screen);
  expectSent(before);
});

test("a lost login response resumes sync with the original edits", async () => {
  const before = pendingChanges();
  const screen = await mount();
  expectExpired(screen);
  calls.length = 0;
  loseSignInResponse();
  await screen.click("Sign in with a passkey");
  expectSignedIn(screen);
  expectSent(before);
});

test("retrying after a lost login response recovers from the 409", async () => {
  const before = pendingChanges();
  const screen = await mount();
  loseSignInResponse({ offlineAfterwards: true });
  await screen.click("Sign in with a passkey");
  // Nothing proves the sign-in yet, so the screen still offers it.
  expectExpired(screen);
  expect(screen.text()).toContain("Passkey not confirmed");
  expect(pendingChanges()).toEqual(before);

  server.intercept = () => undefined;
  calls.length = 0;
  await screen.click("Sign in with a passkey");
  expect(calls[0]).toMatchObject({ action: "options", purpose: "login" });
  expect(calls.some((c) => c.action === "verify")).toBe(false);
  expectSignedIn(screen);
  expectSent(before);
  await screen.click("Sign out");
  expect(server.cookie).toBeNull();
  expectDisconnected();
});

test("reloading after a lost login response keeps and sends the same account's edits", async () => {
  const before = pendingChanges();
  const screen = await mount();
  loseSignInResponse({ offlineAfterwards: true });
  await screen.click("Sign in with a passkey");
  expect(pendingChanges()).toEqual(before);
  expectSignedIn(await reload());
  expectSent(before);
});

test.each([
  ["at once", false],
  ["after a reload", true],
])(
  "a lost login response of another account drops the old queues %s",
  async (_when, reloaded) => {
    let screen = await mount();
    server.passkey = otherId;
    loseSignInResponse({ offlineAfterwards: reloaded });
    await screen.click("Sign in with a passkey");
    if (reloaded) screen = await reload();
    expectSignedIn(screen);
    expectDisconnected();
    // Nothing was offered to the new account, and it isn't connected.
    expect(syncCalls().every((c) => c.accountId === accountId)).toBe(true);
    expect(screen.button("Sync automatically")).toBeDefined();
  },
);

test("reloading with an expired session keeps the queues", async () => {
  const before = pendingChanges();
  await mount();
  expectExpired(await reload());
  expect(pendingChanges()).toEqual(before);
});

test.each(["register", "recover"])(
  "a lost %s response shows the new session",
  async (purpose) => {
    const screen = await mount();
    server.passkey = otherId;
    loseSignInResponse();
    if (purpose === "register") await screen.click("Create account");
    else await screen.recover("0123456789");
    expect(calls).toContainEqual(
      expect.objectContaining({ action: "verify", purpose }),
    );
    expectSignedIn(screen);
    expectDisconnected();
  },
);

test("a cancelled passkey prompt keeps sync paused and the edits queued", async () => {
  const before = pendingChanges();
  const screen = await mount();
  const sent = syncCalls().length;
  confirmPasskey = () => Promise.reject(new Error("NotAllowedError"));
  await screen.click("Sign in with a passkey");
  expectExpired(screen);
  expect(screen.text()).toContain("Passkey not confirmed");
  expect(syncCalls()).toHaveLength(sent);
  expect(pendingChanges()).toEqual(before);
});

test("a status from before another tab's sign-out does not restore the session", async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  // Hold the check that the 401 triggers, as it could resume the session.
  server.intercept = async ({ action }) => {
    if (action !== "status") return;
    if (calls.filter((c) => c.action === "status").length !== 2) return;
    await held;
    return Response.json({ accountId, count: 1 });
  };
  const screen = await mount();
  expectExpired(screen);
  await otherTabSession(null);
  const session = values.get(sessionKey);
  await settle(release);
  expect(values.get(sessionKey)).toBe(session);
  expect(screen.button("Sign out")).toBeUndefined();
});

test("a verified sign-in in another tab resumes paused queues through storage", async () => {
  const before = pendingChanges();
  const screen = await mount();
  expectExpired(screen);
  calls.length = 0;
  server.cookie = accountId;
  await otherTabSession(accountId);
  expectSignedIn(screen);
  expectSent(before);
});

test("another tab signing into a different account disconnects rather than transferring queues", async () => {
  const screen = await mount();
  calls.length = 0;
  server.cookie = otherId;
  await otherTabSession(otherId);
  expect(syncCalls()).toEqual([]);
  expectSignedIn(screen);
  expectDisconnected();
});

test("a different authenticated account drops old queues without auto-connecting local data", async () => {
  const screen = await mount();
  calls.length = 0;
  server.passkey = otherId;
  await screen.click("Sign in with a passkey");
  expectSignedIn(screen);
  expectDisconnected();
  expect(syncCalls()).toEqual([]);
  expect(readPreferenceChange(accountId).initial).toBe(true);
});

test("explicit logout still disconnects queues but keeps local films and preferences", async () => {
  server.cookie = accountId;
  const screen = await mount();
  await screen.click("Sign out");
  expect(server.cookie).toBeNull();
  expect(screen.text()).toContain("Signed out.");
  expectDisconnected();
});

const syncedSearch = {
  id: crypto.randomUUID(),
  cinemaIds: [1],
  cinemas: ["Kino"],
  selectedTags: [],
  timeWindow: "all",
  title: "",
};
const edits: [string, () => void][] = [
  ["a movie edit", () => toggleSavedMovie(movie)],
  ["a search removal", () => saveSearches(() => [])],
  [
    "a genre change",
    () => values.set("waslaeuftin_favorite_genres", '["Drama"]'),
  ],
  ["a language change", () => values.set("waslaeuftin_language", "de")],
];
test.each(edits)(
  "logout asks before dropping only %s, and cancelling keeps it",
  async (_name, edit) => {
    server.cookie = accountId;
    server.searches = [syncedSearch];
    const screen = await mount();
    // Everything is synced; from now on the server can't be reached.
    server.intercept = ({ action }) =>
      ["sync", "preferences", "searches"].includes(action)
        ? new Response(null, { status: 503 })
        : undefined;
    await settle(edit);
    const before = pendingChanges();
    const confirm = spyOn(browser, "confirm").mockReturnValue(false);
    try {
      await screen.click("Sign out");
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(calls.some((c) => c.action === "logout")).toBe(false);
      expect(pendingChanges()).toEqual(before);
      confirm.mockReturnValue(true);
      await screen.click("Sign out");
      expect(server.cookie).toBeNull();
      expect(readWatchlist().account).toBeUndefined();
      expect(searchAccount()).toBeNull();
    } finally {
      confirm.mockRestore();
    }
  },
);

test("logout does not ask when everything is synced", async () => {
  server.cookie = accountId;
  const screen = await mount();
  const confirm = spyOn(browser, "confirm");
  try {
    await screen.click("Sign out");
    expect(confirm).not.toHaveBeenCalled();
    expect(server.cookie).toBeNull();
  } finally {
    confirm.mockRestore();
  }
});

test("stopping movie sync deliberately clears its queue but not other sync settings", async () => {
  server.cookie = accountId;
  server.intercept = ({ action }) =>
    action === "status" ? undefined : new Response(null, { status: 503 });
  const before = pendingChanges();
  const screen = await mount();
  await screen.click("Stop syncing");
  expect(readWatchlist().account).toBeUndefined();
  expect(readWatchlist().movies).toEqual([movie]);
  expect(readPreferenceChange(accountId)).toEqual(before.preferences);
  expect(searchChange()?.body).toEqual(before.searches);
});

test("a changed movie snapshot is retried before any stale response is applied", async () => {
  connectPreferences(null);
  connectSearches(null);
  server.cookie = accountId;
  let release!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => (release = resolve));
  server.intercept = ({ action }) => {
    if (action !== "sync") return;
    return syncCalls().length === 1
      ? held
      : Response.json({ movies: [], unavailable: [] });
  };
  await mount();
  await settle(() => {
    toggleSavedMovie(movie);
    release(Response.json({ movies: [movie], unavailable: [] }));
  });
  expect(syncCalls()).toHaveLength(2);
  expect(syncCalls()[1]).toMatchObject({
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
