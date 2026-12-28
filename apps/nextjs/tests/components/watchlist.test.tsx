import type { ButtonHTMLAttributes, ReactElement } from "react";
import * as React from "react";
import { afterAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { SavedMovie } from "@waslaeuftin/hooks/useWatchlist";
import { EnglishContext } from "@waslaeuftin/lib/language";

// Without a DOM, this stands in for a mounted component: it reads the browser
// snapshot and keeps the subscription for the test to use.
let mounted = true;
let subscribe: (listener: () => void) => () => void = () => () => {};
const realStore = React.useSyncExternalStore;
await mock.module("react", () => ({
  ...React,
  useSyncExternalStore: ((onChange, read, readServer) => {
    if (!mounted) return realStore(onChange, read, readServer);
    subscribe = onChange;
    return read();
  }) as typeof realStore,
}));
const {
  applyAccountMovies,
  readWatchlist,
  setAccountSync,
  storeWatchlist,
  toggleSavedMovie,
  useWatchlist,
  WATCHLIST_KEY,
} = await import("@waslaeuftin/hooks/useWatchlist");
const { WatchlistButton } =
  await import("@waslaeuftin/components/WatchlistButton");
const { syncWatchlist } = await import("@waslaeuftin/helpers/trackerr");

const values = new Map<string, string>();
let storageFull = false;
let storageBlocked = false;
const browser = new EventTarget();
const originals = (["localStorage", "window", "document"] as const).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: browser,
});
const grant = crypto.randomUUID();
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: { cookie: `trackerr_connection=${grant}` },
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

const dune: SavedMovie = {
  movieId: 1,
  name: "Dune",
  tmdbId: 438631,
  coverUrl: "https://covers.example/dune.jpg",
};
const otherDune: SavedMovie = {
  movieId: 2,
  name: "Dune",
  tmdbId: null,
  coverUrl: null,
};
const ids = () => readWatchlist().movies.map((movie) => movie.movieId);
const store = (value: unknown) =>
  values.set(WATCHLIST_KEY, JSON.stringify(value));

beforeEach(() => {
  mounted = true;
  storageFull = false;
  storageBlocked = false;
  // A successful write drops whatever an earlier test could not store.
  toggleSavedMovie(dune);
  values.clear();
});

const accountId = crypto.randomUUID();
const alien: SavedMovie = { movieId: 3, name: "Alien", tmdbId: 348 };
const outside: SavedMovie = { movieId: null, name: "Not listed", tmdbId: 99 };
const queue = (add: number[] = [], remove: number[] = []) => ({
  connectionId: accountId,
  add,
  remove,
});
/** Counts the sync requests that both services would receive. */
const listen = () => {
  const events: string[] = [];
  const record = (event: Event) => void events.push(event.type);
  browser.addEventListener("account-edit", record);
  browser.addEventListener("watchlist-edit", record);
  return {
    events,
    [Symbol.dispose]: () => {
      browser.removeEventListener("account-edit", record);
      browser.removeEventListener("watchlist-edit", record);
    },
  };
};

test("enabling unites the lists once; repeating it never restores remote removals", () => {
  store([dune, otherDune, outside]);
  using heard = listen();
  setAccountSync(accountId);
  expect(readWatchlist().account).toEqual(queue([1, 2]));
  expect(heard.events).toEqual(["account-edit"]);
  applyAccountMovies(readWatchlist(), [dune, otherDune, alien]);
  expect(ids()).toEqual([1, 2, null, 3]);
  expect(readWatchlist().account).toEqual(queue());
  // Every page load enables again.
  setAccountSync(accountId);
  expect(readWatchlist().account).toEqual(queue());
  applyAccountMovies(readWatchlist(), [alien]);
  expect(readWatchlist().movies).toEqual([outside, alien]);
  expect(heard.events).toEqual(["account-edit"]);
});

test("disabling keeps every film and Trackerr; another account inherits no edits", () => {
  const sync = { connectionId: grant, add: [42], remove: [77] };
  store({ movies: [dune, outside], sync, account: queue([1], [3]) });
  const other = crypto.randomUUID();
  setAccountSync(other);
  expect(readWatchlist().account).toEqual({
    connectionId: other,
    add: [1],
    remove: [],
  });
  setAccountSync(null);
  expect(readWatchlist()).toEqual({
    movies: [dune, outside],
    sync,
    temporary: false,
  });
  using heard = listen();
  store([dune]);
  toggleSavedMovie(otherDune);
  expect(heard.events).toEqual([]);
  expect(JSON.parse(values.get(WATCHLIST_KEY)!)).toEqual([dune, otherDune]);
});

test("account edits are stored with the films and cancel each other out", () => {
  store({ movies: [dune], account: queue() });
  using heard = listen();
  toggleSavedMovie(dune);
  toggleSavedMovie(otherDune);
  expect(heard.events).toEqual(["account-edit", "account-edit"]);
  expect(JSON.parse(values.get(WATCHLIST_KEY)!)).toEqual({
    movies: [otherDune],
    account: queue([2], [1]),
  });
  toggleSavedMovie(dune);
  expect(readWatchlist().account).toEqual(queue([2, 1]));
  toggleSavedMovie(outside);
  expect(readWatchlist().account).toEqual(queue([2, 1]));
  // The catalogue can learn a film after Trackerr saved it by TMDB ID.
  toggleSavedMovie({ movieId: 9, name: "Listed", tmdbId: 99 });
  expect(ids()).toEqual([2, 1]);
  expect(readWatchlist().account).toEqual(queue([2, 1], [9]));
});

test("a stale reply retries without acknowledging or overwriting pending edits", () => {
  store({ movies: [dune], account: queue([1], [3]) });
  const before = readWatchlist();
  toggleSavedMovie(dune);
  toggleSavedMovie(otherDune);
  using heard = listen();
  applyAccountMovies(before, [dune]);
  expect(heard.events).toEqual(["account-edit"]);
  expect(ids()).toEqual([2]);
  expect(readWatchlist().account).toEqual(queue([2], [3, 1]));
  applyAccountMovies(readWatchlist(), [otherDune]);
  expect(ids()).toEqual([2]);
  expect(readWatchlist().account).toEqual(queue());
});

test("a retired catalogue entry doesn't delete a synced movie from Trackerr", () => {
  store({ movies: [dune, alien], account: queue(), sync: queue() });
  applyAccountMovies(readWatchlist(), [dune], [3]);
  expect(ids()).toEqual([1, 3]);
  expect(readWatchlist().sync?.remove).toEqual([]);
});

test("a film the server doesn't list survives later replies", () => {
  store({ movies: [dune, alien], account: queue([1, 3]) });
  using heard = listen();
  applyAccountMovies(readWatchlist(), [dune]);
  applyAccountMovies(readWatchlist(), [dune]);
  expect(ids()).toEqual([1, 3]);
  expect(readWatchlist().account).toEqual(queue([3]));
  expect(heard.events).toEqual([]);
  // The catalogue replaced its entry for the same TMDB film.
  const replaced = { ...alien, movieId: 8 };
  applyAccountMovies(readWatchlist(), [dune, replaced]);
  expect(readWatchlist().movies).toEqual([dune, replaced]);
  expect(readWatchlist().account).toEqual(queue());
});

test("replies for a disabled or lost account change nothing; lost storage deletes nothing", () => {
  store({ movies: [dune], account: queue() });
  const before = readWatchlist();
  expect(() => applyAccountMovies(before, [{ name: "" }])).toThrow();
  setAccountSync(null);
  applyAccountMovies(before, []);
  expect(ids()).toEqual([1]);
  values.clear();
  applyAccountMovies(before, [alien]);
  expect(ids()).toEqual([]);
  setAccountSync(accountId);
  expect(readWatchlist().account).toEqual(queue());
  applyAccountMovies(readWatchlist(), [dune]);
  expect(ids()).toEqual([1]);
});

test("account edits survive full storage; blocked storage can't enable sync", () => {
  store({ movies: [dune], account: queue() });
  storageFull = true;
  toggleSavedMovie(dune);
  toggleSavedMovie(otherDune);
  expect(readWatchlist()).toMatchObject({
    temporary: true,
    account: queue([2], [1]),
  });
  expect(() => applyAccountMovies(readWatchlist(), [otherDune])).toThrow();
  expect(readWatchlist().account).toEqual(queue([2], [1]));
  storageFull = false;
  toggleSavedMovie(alien);
  expect(JSON.parse(values.get(WATCHLIST_KEY)!)).toMatchObject({
    account: queue([2, 3], [1]),
  });
  storageBlocked = true;
  expect(() => setAccountSync(accountId)).toThrow();
});

test("account changes reach Trackerr once and keep its waiting edits", () => {
  store({
    movies: [dune, otherDune],
    sync: { connectionId: grant, add: [42], remove: [77] },
    account: queue(),
  });
  using heard = listen();
  applyAccountMovies(readWatchlist(), [otherDune, alien]);
  applyAccountMovies(readWatchlist(), [otherDune, alien]);
  expect(readWatchlist().sync).toEqual({
    connectionId: grant,
    add: [42, 348],
    remove: [77, 438631],
  });
  expect(readWatchlist().account).toEqual(queue());
  // A film that lost its TMDB match is still saved, so Trackerr keeps it.
  applyAccountMovies(readWatchlist(), [otherDune, { ...alien, tmdbId: null }]);
  expect(readWatchlist().sync?.remove).toEqual([77, 438631]);
  expect(heard.events).toEqual(["watchlist-edit"]);
});

test("Trackerr changes reach the account once and disconnecting keeps its queue", async () => {
  store({
    movies: [dune, otherDune],
    sync: { connectionId: grant, add: [], remove: [] },
    account: queue([2]),
  });
  using heard = listen();
  const api = spyOn(globalThis, "fetch");
  try {
    api.mockImplementation((() =>
      Promise.resolve(
        Response.json({ movies: [alien, outside] }),
      )) as unknown as typeof fetch);
    expect(await syncWatchlist(grant)).toBe("synced");
    expect(readWatchlist().account).toEqual(queue([2, 3], [1]));
    applyAccountMovies(readWatchlist(), [otherDune, alien]);
    expect(await syncWatchlist(grant)).toBe("synced");
    expect(ids()).toEqual([2, 3, null]);
    expect(readWatchlist().account).toEqual(queue());
    expect(readWatchlist().sync).toEqual({
      connectionId: grant,
      add: [],
      remove: [],
    });
    expect(heard.events).toEqual(["account-edit"]);
    toggleSavedMovie(dune);
    storeWatchlist(readWatchlist().movies);
    expect(readWatchlist().sync).toBeUndefined();
    expect(readWatchlist().account).toEqual(queue([1]));
  } finally {
    api.mockRestore();
  }
});

test("movies with the same title are saved and removed by catalogue ID", () => {
  toggleSavedMovie(dune);
  toggleSavedMovie(otherDune);
  expect(readWatchlist()).toEqual({
    movies: [dune, otherDune],
    temporary: false,
  });
  // Everything a reload needs is in storage, not in module state.
  expect(JSON.parse(values.get(WATCHLIST_KEY)!)).toEqual([dune, otherDune]);
  // A renamed movie is still the same one.
  toggleSavedMovie({ movieId: 1, name: "Dune: Part One" });
  expect(ids()).toEqual([2]);
});

test("damaged storage is ignored, invalid and repeated entries are dropped", () => {
  for (const raw of ["{", "null", "{}", "3"]) {
    values.set(WATCHLIST_KEY, raw);
    expect(ids()).toEqual([]);
  }
  store([
    null,
    { name: "Ohne ID" },
    { ...dune, movieId: "1" },
    { ...dune, name: "" },
    { ...dune, coverUrl: 3 },
    { movieId: 3, name: "Alien" },
    otherDune,
    otherDune,
  ]);
  expect(ids()).toEqual([3, 2]);
});

test("changes last for the visit when storage is full, then get stored", () => {
  toggleSavedMovie(dune);
  storageFull = true;
  toggleSavedMovie(dune);
  toggleSavedMovie(otherDune);
  expect(readWatchlist()).toEqual({ movies: [otherDune], temporary: true });
  // Another tab saves a movie meanwhile; neither side is lost.
  const alien = { movieId: 3, name: "Alien" };
  store([dune, alien]);
  expect(ids()).toEqual([3, 2]);
  storageFull = false;
  toggleSavedMovie({ movieId: 4, name: "Heat" });
  expect(readWatchlist().temporary).toBe(false);
  expect(
    (JSON.parse(values.get(WATCHLIST_KEY)!) as SavedMovie[]).map(
      (movie) => movie.movieId,
    ),
  ).toEqual([3, 2, 4]);
});

test("blocked storage is reported before anything is saved", () => {
  storageBlocked = true;
  expect(readWatchlist()).toEqual({ movies: [], temporary: true });
  toggleSavedMovie(dune);
  expect(ids()).toEqual([1]);
  toggleSavedMovie(dune);
  expect(ids()).toEqual([]);
});

test("mounted lists hear about changes here and in other tabs", () => {
  useWatchlist();
  const listener = mock(() => {});
  const unsubscribe = subscribe(listener);
  const before = readWatchlist();
  expect(readWatchlist()).toBe(before);
  toggleSavedMovie(dune);
  expect(listener).toHaveBeenCalledTimes(1);
  store([otherDune]);
  browser.dispatchEvent(new Event("storage"));
  expect(listener).toHaveBeenCalledTimes(2);
  expect(useWatchlist().movies).toEqual([otherDune]);
  unsubscribe();
  toggleSavedMovie(dune);
  browser.dispatchEvent(new Event("storage"));
  expect(listener).toHaveBeenCalledTimes(2);
});

test("the button toggles its own movie and announces the state", () => {
  const html = (movie: SavedMovie) =>
    renderToStaticMarkup(<WatchlistButton movie={movie} />);
  expect(html(dune)).toContain('aria-label="Dune merken"');
  expect(html(dune)).toContain('aria-pressed="false"');
  let click: (() => void) | undefined;
  function CaptureButton() {
    const button = WatchlistButton({ movie: dune }) as ReactElement<
      ButtonHTMLAttributes<HTMLButtonElement>
    >;
    click = button.props.onClick as () => void;
    return button;
  }
  renderToStaticMarkup(<CaptureButton />);
  expect(click).toBeDefined();
  click?.();
  expect(html(dune)).toContain('aria-label="Dune merken"');
  expect(html(dune)).toContain('aria-pressed="true"');
  expect(html(otherDune)).toContain('aria-pressed="false"');
});

test("English bookmark labels translate without changing the movie or saved state", () => {
  const html = renderToStaticMarkup(
    <EnglishContext value={true}>
      <WatchlistButton movie={dune} />
    </EnglishContext>,
  );
  expect(html).toContain('aria-label="Save Dune"');
  expect(html).toContain('title="Add to watchlist"');
  expect(html).toContain('aria-pressed="false"');
  expect(readWatchlist().movies).toEqual([]);
});

test("server HTML never contains saved movies", () => {
  toggleSavedMovie(dune);
  mounted = false;
  const List = () => <p>{useWatchlist().movies.length} Filme</p>;
  expect(renderToStaticMarkup(<List />)).toBe("<p>0 Filme</p>");
  expect(renderToStaticMarkup(<WatchlistButton movie={dune} />)).toContain(
    'aria-pressed="false"',
  );
});

test("Trackerr merges by TMDB ID, preserves local-only films and retries explicit removals", async () => {
  store([dune, otherDune]);
  const outside = { movieId: null, tmdbId: 99, name: "Not listed" };
  const api = spyOn(globalThis, "fetch");
  try {
    api
      .mockResolvedValueOnce(Response.json({ movies: [outside] }))
      .mockResolvedValueOnce(Response.json({ movies: [outside, dune] }));
    expect(await syncWatchlist(grant)).toBe("synced");
    expect(ids()).toEqual([1, 2, null]);
    expect(api.mock.calls[1]?.[1]?.body).toBe(
      JSON.stringify({ connectionId: grant, add: [438631], remove: [] }),
    );
    toggleSavedMovie(outside);
    api.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await syncWatchlist(grant).catch(() => "failed")).toBe("failed");
    expect(ids()).toEqual([1, 2]);
    api.mockResolvedValueOnce(Response.json({ movies: [] }));
    await syncWatchlist(grant);
    expect(api.mock.calls[3]?.[1]?.body).toBe(
      JSON.stringify({ connectionId: grant, add: [], remove: [99] }),
    );
    expect(ids()).toEqual([2]);
  } finally {
    api.mockRestore();
  }
});

test("an unavailable TMDB film stays queued without blocking other edits", async () => {
  const missing = { movieId: 3, tmdbId: 77, name: "Missing" };
  store({
    movies: [missing, dune],
    sync: { connectionId: grant, add: [77, 438631], remove: [99] },
  });
  const api = spyOn(globalThis, "fetch");
  try {
    api
      .mockResolvedValueOnce(Response.json({ tmdbId: 77 }, { status: 422 }))
      .mockResolvedValueOnce(Response.json({ movies: [dune] }));
    expect(await syncWatchlist(grant)).toBe("failed");
    expect(api.mock.calls[1]?.[1]?.body).toBe(
      JSON.stringify({ connectionId: grant, add: [438631], remove: [99] }),
    );
    expect(ids()).toEqual([3, 1]);
    expect(readWatchlist().sync?.add).toEqual([77]);
  } finally {
    api.mockRestore();
  }
});

test("an edit during refresh beats the stale response; a new grant never inherits deletions", async () => {
  store({
    movies: [dune],
    sync: { connectionId: crypto.randomUUID(), add: [], remove: [99] },
  });
  const api = spyOn(globalThis, "fetch");
  try {
    api.mockResolvedValueOnce(Response.json({ movies: [dune] }));
    await syncWatchlist(grant);
    expect(api.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ connectionId: grant, add: [], remove: [] }),
    );
    api
      .mockResolvedValueOnce(Response.json({ movies: [dune] }))
      .mockResolvedValueOnce(Response.json({ movies: [] }));
    const refresh = syncWatchlist(grant);
    toggleSavedMovie(dune);
    await refresh;
    expect(ids()).toEqual([]);
    expect(api.mock.calls[2]?.[1]?.body).toBe(
      JSON.stringify({ connectionId: grant, add: [], remove: [438631] }),
    );
  } finally {
    api.mockRestore();
  }
});
