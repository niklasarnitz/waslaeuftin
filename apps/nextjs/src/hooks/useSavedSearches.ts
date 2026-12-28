"use client";

import { useMemo, useSyncExternalStore } from "react";
import { z } from "zod";

import type { Search } from "@waslaeuftin/helpers/savedSearch";
import {
  accountSearch,
  PUSH_RETENTION_MS,
  searchKey,
  searchSchema,
} from "@waslaeuftin/helpers/savedSearch";

const key = "waslaeuftin_saved_searches";
export { key as searchStorageKey };
const saved = searchSchema.extend({
  cinemas: z.array(z.string()),
  seen: z.array(z.int32().positive()),
  pushUntil: z.number().optional(),
});
export type SavedSearch = z.infer<typeof saved>;
const list = saved.array().max(10);
const connected = z.object({
  accountId: z.uuid(),
  searches: list,
  ids: z.record(z.uuid(), z.uuid()),
  remove: z.array(z.uuid()),
});
const incoming = accountSearch
  .extend({ cinemas: z.array(z.string()) })
  .array()
  .max(10);
type Match = {
  id: number;
  dateTime: string;
  movieId: number;
  name: string;
  cinema: string;
  slug: string;
};

function read() {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function parse(raw: string | null) {
  const data: unknown = JSON.parse(raw ?? "[]");
  const state = Array.isArray(data)
    ? { accountId: null, searches: list.parse(data), ids: {}, remove: [] }
    : connected.parse(data);
  for (const search of state.searches) {
    if (search.pushUntil && search.pushUntil <= Date.now())
      search.frequency = "off";
  }
  return state;
}
function store(state: ReturnType<typeof parse>) {
  localStorage.setItem(
    key,
    JSON.stringify(state.accountId ? state : state.searches),
  );
  window.dispatchEvent(new Event(key));
}
export function searchAccount() {
  try {
    return parse(read()).accountId;
  } catch {
    return null;
  }
}
export function currentSearches() {
  return parse(localStorage.getItem(key)).searches;
}
export function connectSearches(accountId: string | null) {
  if (accountId === searchAccount()) return;
  const searches = currentSearches();
  store({ accountId, searches, ids: {}, remove: [] });
  window.dispatchEvent(new Event("search-edit"));
}
export function searchChange() {
  const raw = read();
  const state = parse(raw);
  if (!state.accountId) return null;
  const { accountId, searches, ids, remove } = state;
  const add = searches
    .filter((s) => !ids[s.id])
    .map((s) => accountSearch.parse(s));
  return { raw, body: { action: "searches", accountId, add, remove } };
}
export async function applySearches(raw: string | null, response: unknown) {
  if (read() !== raw) return;
  const state = parse(raw);
  if (!state.accountId) return;
  const remote = incoming.parse(response);
  // Keep the browser's original ID: its push delivery history uses that ID.
  const local = new Map(state.searches.map((s) => [searchKey(s), s]));
  const ids: Record<string, string> = {};
  let searches = remote.map((s): SavedSearch => {
    const existing = local.get(searchKey(s));
    const id = existing?.id ?? s.id;
    ids[id] = s.id;
    return existing ?? { ...s, frequency: "off", seen: [] };
  });
  if (state.searches.some((s) => s.frequency !== "off" && !ids[s.id])) {
    // Do not lose the local control for an alert if unsubscribing fails.
    searches = await syncAlerts(searches, null, false);
    if (read() !== raw) return;
  }
  store({ accountId: state.accountId, searches, ids, remove: [] });
}
function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(key, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(key, listener);
  };
}
export function useSavedSearches() {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  return useMemo(() => {
    try {
      return parse(raw).searches;
    } catch {
      return [];
    }
  }, [raw]);
}

export async function loadMatches(search: Search): Promise<Match[]> {
  const response = await fetch("/api/kino-abo/matches", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-kino-abo": "1" },
    body: JSON.stringify(searchSchema.parse(search)),
  });
  if (!response.ok) throw new Error("Programme unavailable");
  return response.json() as Promise<Match[]>;
}

export function saveSearches(
  change: (current: SavedSearch[]) => SavedSearch[],
) {
  const state = parse(localStorage.getItem(key));
  const next = change(state.searches);
  const removed = state.searches.filter(
    (s) => !next.some((n) => n.id === s.id),
  );
  if (state.accountId)
    for (const s of removed) state.remove.push(state.ids[s.id] ?? s.id);
  const edited = removed.length || next.length !== state.searches.length;
  store({ ...state, searches: next });
  if (state.accountId && edited) window.dispatchEvent(new Event("search-edit"));
}

export async function syncAlerts(
  searches: SavedSearch[],
  publicKey: string | null,
  enabling: boolean,
) {
  const active = searches
    .filter((s) => s.frequency !== "off")
    .map((s) => searchSchema.parse(s));
  if (
    enabling &&
    Notification.permission !== "granted" &&
    (await Notification.requestPermission()) !== "granted"
  )
    throw new Error("Permission denied");
  if (!enabling && !("serviceWorker" in navigator)) return searches;
  const worker = await navigator.serviceWorker.register("/kino-abo/sw.js");
  // This worker only handles push. Its scope deliberately excludes the page,
  // so navigator.serviceWorker.ready would never resolve here.
  const installing = worker.installing ?? worker.waiting;
  if (!worker.active && installing) {
    await new Promise<void>((resolve, reject) => {
      installing.addEventListener("statechange", () => {
        if (installing.state === "activated") resolve();
        if (installing.state === "redundant")
          reject(new Error("Worker unavailable"));
      });
    });
  }
  let subscription = await worker.pushManager.getSubscription();
  if (!subscription) {
    if (!enabling) return searches;
    if (!publicKey) throw new Error("Push unavailable");
    subscription = await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
  }
  const response = await fetch("/api/kino-abo", {
    method: active.length ? "PUT" : "DELETE",
    headers: { "Content-Type": "application/json", "x-kino-abo": "1" },
    body: JSON.stringify(
      active.length ? { subscription, searches: active } : { subscription },
    ),
  });
  if (response.status === 422) throw new Error("too-broad");
  if (!response.ok) throw new Error("Push update failed");
  if (!active.length) await subscription.unsubscribe();
  const pushUntil = Date.now() + PUSH_RETENTION_MS;
  return searches.map((s) => (s.frequency === "off" ? s : { ...s, pushUntil }));
}
