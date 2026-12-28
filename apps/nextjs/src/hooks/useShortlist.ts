"use client";

import { useSyncExternalStore } from "react";

export const SHORTLIST_KEY = "waslaeuftin_shortlist";
export const MAX_SHORTLIST = 12;

const isShowingId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

const parse = (raw: string | null): number[] => {
  try {
    const stored: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(stored) ? stored.filter(isShowingId) : [];
  } catch {
    // Damaged storage counts as empty.
    return [];
  }
};

const EMPTY: number[] = [];
const listeners = new Set<() => void>();
// Changes the browser refused to store; `false` is a removal. They are applied
// on top of storage, so changes from other tabs still count.
let unsaved: ReadonlyMap<number, boolean> = new Map();
let cache: {
  raw: string | null;
  unsaved: typeof unsaved;
  ids: number[];
} | null = null;

/** Returns the same array until the selection changes. */
export const readShortlist = (): number[] => {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(SHORTLIST_KEY);
  } catch {
    // Blocked storage: the selection lasts for this visit.
  }
  if (cache?.raw !== raw || cache.unsaved !== unsaved) {
    const ids = new Set(parse(raw));
    for (const [id, selected] of unsaved) {
      if (selected) ids.add(id);
      else ids.delete(id);
    }
    cache = { raw, unsaved, ids: [...ids].slice(0, MAX_SHORTLIST) };
  }
  return cache.ids;
};

const store = (ids: number[], changes: [number, boolean][]) => {
  try {
    // Throws when reading is blocked, so an unread list is never overwritten.
    localStorage.getItem(SHORTLIST_KEY);
    localStorage.setItem(SHORTLIST_KEY, JSON.stringify(ids));
    unsaved = new Map();
  } catch {
    unsaved = new Map([...unsaved, ...changes]);
  }
  listeners.forEach((listener) => listener());
};

/** Selects or deselects a showing. Returns false, changing nothing, when the
 * ID is invalid or the shortlist is already full.
 */
export const toggleShowing = (id: number): boolean => {
  const ids = readShortlist();
  const selected = !ids.includes(id);
  if (selected && (!isShowingId(id) || ids.length >= MAX_SHORTLIST))
    return false;
  store(selected ? [...ids, id] : ids.filter((other) => other !== id), [
    [id, selected],
  ]);
  return true;
};

export const clearShortlist = () =>
  store(
    [],
    readShortlist().map((id) => [id, false]),
  );

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

/** The selected showing IDs, oldest selection first; empty while rendering on
 * the server.
 */
export const useShortlist = (): number[] =>
  useSyncExternalStore(subscribe, readShortlist, () => EMPTY);

/** One showing's state; re-renders only when that changes. "full" means it is
 * not selected and there is no room for it.
 */
export const useShowingSelection = (id: number) =>
  useSyncExternalStore(
    subscribe,
    () => {
      const ids = readShortlist();
      if (ids.includes(id)) return "selected";
      return ids.length >= MAX_SHORTLIST ? "full" : "available";
    },
    () => "available",
  );
