"use client";

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
// Holds values for this visit when the browser refuses to store them.
const unsaved = new Map<string, string>();

export const readPreference = (key: string) => {
  const raw = unsaved.get(key);
  if (raw !== undefined) return raw;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const isPreferenceUnsaved = (key: string) => unsaved.has(key);

export const subscribePreferences = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

/** Stores a local edit. Values that belong together go in one call, so that
 * nobody reads them half changed. `synced` is off for browser-only state. */
export const writePreferences = (
  entries: Record<string, string>,
  synced = true,
) => {
  for (const [key, raw] of Object.entries(entries)) {
    try {
      localStorage.setItem(key, raw);
      unsaved.delete(key);
    } catch {
      unsaved.set(key, raw);
    }
  }
  listeners.forEach((listener) => listener());
  if (synced) globalThis.dispatchEvent(new Event("preference-edit"));
};

/** Stores values from the account, in order, without announcing an edit.
 * Throws at the first one the browser refuses. */
export const replacePreferences = (entries: Record<string, string>) => {
  try {
    for (const [key, raw] of Object.entries(entries)) {
      if (localStorage.getItem(key) !== raw) localStorage.setItem(key, raw);
      unsaved.delete(key);
    }
  } finally {
    listeners.forEach((listener) => listener());
  }
};

/** Remembers one of `options` in this browser; the first option is the default. */
export function useStoredPreference<T extends string>(
  key: string,
  options: readonly [T, ...T[]],
) {
  const stored = useSyncExternalStore(
    subscribePreferences,
    () => readPreference(key),
    () => null,
  );
  const value = options.find((option) => option === stored) ?? options[0];
  const storeValue = (newValue: T) => writePreferences({ [key]: newValue });

  return [value, storeValue] as const;
}
