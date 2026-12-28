"use client";

import { useSyncExternalStore } from "react";

export const WATCHLIST_KEY = "waslaeuftin_watchlist";

/** A Trackerr film can predate its first appearance in the local catalogue. */
export type SavedMovie = {
  name: string;
  coverUrl?: string | null;
} & (
  | { movieId: number; tmdbId?: number | null }
  | { movieId: null; tmdbId: number }
);

export const savedKey = (movie: SavedMovie) =>
  movie.movieId ?? `tmdb:${movie.tmdbId}`;
type Key = ReturnType<typeof savedKey>;

export interface SyncQueue {
  connectionId: string;
  add: number[];
  remove: number[];
}

interface Watchlist {
  movies: SavedMovie[];
  /** Edits waiting for Trackerr, by TMDB ID. */
  sync?: SyncQueue;
  /** Edits waiting for the passkey account, by catalogue ID. */
  account?: SyncQueue;
  /** The browser refuses storage, so changes only last for this visit. */
  temporary: boolean;
}

const validId = (value: unknown): value is number =>
  Number.isSafeInteger(value) &&
  Number(value) > 0 &&
  Number(value) <= 2147483647;

const isQueue = (value: unknown): value is SyncQueue => {
  const queue = value as Partial<SyncQueue> | null | undefined;
  return (
    typeof queue?.connectionId === "string" &&
    Array.isArray(queue.add) &&
    queue.add.every(validId) &&
    Array.isArray(queue.remove) &&
    queue.remove.every(validId)
  );
};

function enqueue(sync: SyncQueue, id: number, remove: boolean) {
  const next = {
    connectionId: sync.connectionId,
    add: sync.add.filter((i) => i !== id),
    remove: sync.remove.filter((i) => i !== id),
  };
  (remove ? next.remove : next.add).push(id);
  return next;
}

export const isSavedMovie = (value: unknown): value is SavedMovie => {
  if (typeof value !== "object" || value === null) return false;
  const movie = value as Partial<Record<keyof SavedMovie, unknown>>;
  return (
    (validId(movie.movieId) ||
      (movie.movieId === null && validId(movie.tmdbId))) &&
    typeof movie.name === "string" &&
    movie.name !== "" &&
    (movie.tmdbId == null || Number.isSafeInteger(movie.tmdbId)) &&
    (movie.coverUrl == null || typeof movie.coverUrl === "string")
  );
};

const parse = (raw: string | null): Omit<Watchlist, "temporary"> => {
  try {
    const stored: unknown = JSON.parse(raw ?? "[]");
    // Anonymous lists keep their original array format. Linked lists store
    // pending edits in the same write, so a reload can't lose an offline edit.
    const list = (
      Array.isArray(stored) ? { movies: stored } : stored
    ) as Partial<Watchlist> | null;
    if (!Array.isArray(list?.movies)) return { movies: [] };
    const movies = list.movies.filter(isSavedMovie);
    return {
      movies,
      sync: isQueue(list.sync) ? list.sync : undefined,
      account: isQueue(list.account) ? list.account : undefined,
    };
  } catch {
    // Damaged storage counts as empty.
    return { movies: [] };
  }
};

const EMPTY: Watchlist = { movies: [], temporary: false };
const listeners = new Set<() => void>();
// Changes the browser refused to store, by catalogue ID; `null` is a removal.
// They are applied on top of storage, so changes from other tabs still count.
let unsaved: ReadonlyMap<Key, SavedMovie | null> = new Map();
let cache: {
  raw: string | null;
  blocked: boolean;
  unsaved: typeof unsaved;
  watchlist: Watchlist;
} | null = null;

/** Returns the same object until the list changes, as every button reads it. */
export const readWatchlist = (): Watchlist => {
  let raw: string | null = null;
  let blocked = false;
  try {
    raw = localStorage.getItem(WATCHLIST_KEY);
  } catch {
    blocked = true;
  }
  if (
    cache?.raw !== raw ||
    cache.blocked !== blocked ||
    cache.unsaved !== unsaved
  ) {
    const stored = parse(raw);
    const movies = new Map(
      stored.movies.map((movie) => [savedKey(movie), movie]),
    );
    for (const [movieId, movie] of unsaved) {
      const id = (movie ?? movies.get(movieId))?.tmdbId;
      if (stored.sync && validId(id))
        stored.sync = enqueue(stored.sync, id, !movie);
      if (stored.account && validId(movieId))
        stored.account = enqueue(stored.account, movieId, !movie);
      if (movie) movies.set(movieId, movie);
      else movies.delete(movieId);
    }
    cache = {
      raw,
      blocked,
      unsaved,
      watchlist: {
        ...stored,
        movies: [...movies.values()],
        temporary: blocked || unsaved.size > 0,
      },
    };
  }
  return cache.watchlist;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

const matches = (a: SavedMovie, b: SavedMovie) =>
  savedKey(a) === savedKey(b) || (!!a.tmdbId && a.tmdbId === b.tmdbId);

/** Stores the movies and both queues in one write, or throws. */
function write({ movies, sync, account }: Omit<Watchlist, "temporary">) {
  // Throws when reading is blocked, so an unread list is never overwritten.
  localStorage.getItem(WATCHLIST_KEY);
  localStorage.setItem(
    WATCHLIST_KEY,
    JSON.stringify(sync || account ? { movies, sync, account } : movies),
  );
  unsaved = new Map();
  listeners.forEach((listener) => listener());
}

/** Queues what one service changed for the other; the same queue if nothing. */
function queueChanges(
  queue: SyncQueue | undefined,
  before: SavedMovie[],
  after: SavedMovie[],
  idOf: (movie: SavedMovie) => number | null | undefined,
) {
  if (!queue) return undefined;
  const known = new Set(before.map(idOf));
  const keys = new Set(after.map(savedKey));
  const tmdbIds = new Set(after.map((m) => m.tmdbId));
  let next = queue;
  for (const movie of before) {
    const id = idOf(movie);
    // A film that only changed its catalogue or TMDB ID was not removed.
    const kept =
      keys.has(savedKey(movie)) ||
      (!!movie.tmdbId && tmdbIds.has(movie.tmdbId));
    if (validId(id) && !kept) next = enqueue(next, id, true);
  }
  for (const movie of after) {
    const id = idOf(movie);
    if (validId(id) && !known.has(id)) next = enqueue(next, id, false);
  }
  return next;
}

/** Stores Trackerr's result; omitting `sync` disconnects Trackerr. The account
 * queue stays and receives whatever this changes in the list. */
export function storeWatchlist(movies: SavedMovie[], sync?: SyncQueue) {
  const current = readWatchlist();
  const account = queueChanges(
    current.account,
    current.movies,
    movies,
    (m) => m.movieId,
  );
  write({ movies, sync, account });
  if (account !== current.account)
    window.dispatchEvent(new Event("account-edit"));
}

/** Turns account sync on or off; throws if the browser can't store that.
 * Turning it on queues every catalogue film, so both lists are united once.
 * Repeating the same account does nothing: queueing everything again would
 * bring back films removed on other devices. */
export function setAccountSync(accountId: string | null) {
  const { movies, sync, account } = readWatchlist();
  if ((account?.connectionId ?? null) === accountId) return;
  if (accountId === null) {
    write({ movies, sync });
    return;
  }
  const add = movies.flatMap((m) => (m.movieId ? [m.movieId] : []));
  write({
    movies,
    sync,
    account: { connectionId: accountId, add, remove: [] },
  });
  window.dispatchEvent(new Event("account-edit"));
}

/** Applies the account's full list, returned after it accepted the edits in
 * `before.account`. Throws without changing anything if it can't be applied. */
export function applyAccountMovies(
  before: ReturnType<typeof readWatchlist>,
  incoming: SavedMovie[],
  unavailable: number[] = [],
) {
  const current = readWatchlist();
  const { account } = current;
  const sent = before.account;
  if (!account || account.connectionId !== sent?.connectionId)
    throw new Error("Account changed");
  if (!incoming.every(isSavedMovie)) throw new Error("Incomplete watchlist");
  const remove = account.remove.filter((i) => !sent.remove.includes(i));
  const remote = new Map(
    incoming
      .filter((m) => !m.movieId || !remove.includes(m.movieId))
      .map((m) => [savedKey(m), m]),
  );
  const byTmdbId = new Map([...remote.values()].map((m) => [m.tmdbId, m]));
  const merged = new Map<Key, SavedMovie>();
  for (const movie of current.movies) {
    const match =
      remote.get(savedKey(movie)) ??
      (movie.tmdbId ? byTmdbId.get(movie.tmdbId) : undefined);
    if (match) merged.set(savedKey(match), match);
    else if (
      !movie.movieId ||
      account.add.includes(movie.movieId) ||
      unavailable.includes(movie.movieId)
    )
      merged.set(savedKey(movie), movie);
  }
  for (const [key, movie] of remote) merged.set(key, movie);
  // A sent film missing from the reply isn't in the server's catalogue. It
  // stays queued, or the next reply would look like a removal elsewhere.
  const add = account.add.filter(
    (i) => !sent.add.includes(i) || (merged.has(i) && !remote.has(i)),
  );
  const movies = [...merged.values()];
  const sync = queueChanges(
    current.sync,
    current.movies,
    movies,
    (m) => m.tmdbId,
  );
  write({ movies, sync, account: { ...account, add, remove } });
  if (sync !== current.sync) window.dispatchEvent(new Event("watchlist-edit"));
}

/** Saves the movie, or removes it if it was already saved. */
export const toggleSavedMovie = ({
  movieId,
  name,
  tmdbId,
  coverUrl,
}: SavedMovie) => {
  const incoming = { movieId, name, tmdbId, coverUrl } as SavedMovie;
  const current = readWatchlist();
  const existing = current.movies.filter((m) => matches(m, incoming));
  const movies = current.movies.filter((m) => !matches(m, incoming));
  const removing = existing.length > 0;
  if (!removing) movies.push(incoming);
  let { sync, account } = current;
  // The saved copy may know this film by another ID; remove it under each one.
  for (const movie of [...existing, incoming]) {
    if (sync && validId(movie.tmdbId))
      sync = enqueue(sync, movie.tmdbId, removing);
    if (account && validId(movie.movieId))
      account = enqueue(account, movie.movieId, removing);
  }
  try {
    write({ movies, sync, account });
  } catch {
    const next = new Map(unsaved);
    for (const movie of [...existing, incoming])
      next.set(savedKey(movie), removing ? null : incoming);
    unsaved = next;
    listeners.forEach((listener) => listener());
    return;
  }
  if (sync) window.dispatchEvent(new Event("watchlist-edit"));
  if (account !== current.account)
    window.dispatchEvent(new Event("account-edit"));
};

/** Whether one movie is saved; re-renders only when that changes. */
export const useIsMovieSaved = (movie: SavedMovie) =>
  useSyncExternalStore(
    subscribe,
    () => readWatchlist().movies.some((m) => matches(m, movie)),
    () => false,
  );

/** The movies saved in this browser, oldest first; empty while rendering on
 * the server.
 */
export const useWatchlist = () =>
  useSyncExternalStore(subscribe, readWatchlist, () => EMPTY);
