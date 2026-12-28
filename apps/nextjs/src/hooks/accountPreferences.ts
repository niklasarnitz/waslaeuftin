"use client";

import { z } from "zod";

import type {
  AccountPreferences,
  preferenceChange,
} from "@waslaeuftin/helpers/accountPreferences";
import {
  accountPreferences,
  areaKey,
  diffPreferences,
  mergePreferences,
  parsePreferences,
} from "@waslaeuftin/helpers/accountPreferences";
import {
  EXCLUSIONS_KEY,
  PINS_KEY,
} from "@waslaeuftin/hooks/useCinemaPreferences";
import { GENRES_KEY } from "@waslaeuftin/hooks/useRecommendationPreferences";
import {
  clampRadius,
  readSavedAreas,
  SAVED_AREAS_KEY,
} from "@waslaeuftin/hooks/useSavedAreas";
import {
  readPreference,
  replacePreferences,
} from "@waslaeuftin/hooks/useStoredPreference";

const SYNC_KEY = "waslaeuftin_preference_sync";
const VALUE_KEYS = {
  language: "waslaeuftin_language",
  format: "waslaeuftin_format",
  source: "waslaeuftin_recommendation_source",
  view: "waslaeuftin_view",
  sort: "waslaeuftin_sort_by",
} satisfies Record<keyof AccountPreferences["values"], string>;

const EMPTY: AccountPreferences = {
  areas: [],
  cinemas: [],
  genres: [],
  values: {},
};
const syncState = z.object({
  accountId: z.string(),
  preferences: accountPreferences,
});

const readJson = (key: string): unknown => {
  try {
    return JSON.parse(readPreference(key) ?? "null");
  } catch {
    return null;
  }
};

/** The account's preferences as this browser last applied them. */
const readBaseline = (accountId: string) => {
  const { data } = syncState.safeParse(readJson(SYNC_KEY));
  return data?.accountId === accountId ? data.preferences : null;
};

/** Every edit writes its key, even when it empties a list. A missing or
 * damaged list is therefore not a removal and falls back to the baseline. */
const readLocal = (baseline: AccountPreferences) => {
  const saved = readJson(SAVED_AREAS_KEY) as { areas?: unknown } | null;
  const cinemas = (key: string, choice: "pin" | "exclude"): unknown[] => {
    const stored = readJson(key);
    return Array.isArray(stored)
      ? stored.map((cinema: unknown) => ({ ...(cinema as object), choice }))
      : baseline.cinemas.filter((cinema) => cinema.choice === choice);
  };
  const exclusions = cinemas(EXCLUSIONS_KEY, "exclude");
  const pins = cinemas(PINS_KEY, "pin");
  const genres = readJson(GENRES_KEY);
  const local = parsePreferences({
    areas: Array.isArray(saved?.areas)
      ? readSavedAreas().areas
      : baseline.areas,
    cinemas: [...pins, ...exclusions],
    genres: Array.isArray(genres) ? genres : baseline.genres,
    values: Object.fromEntries(
      Object.entries(VALUE_KEYS).map(([name, key]) => [
        name,
        readPreference(key),
      ]),
    ),
  });
  // Exclusions come last and win, as they do in the listings.
  return {
    ...local,
    cinemas: [...new Map(local.cinemas.map((c) => [c.id, c])).values()],
  };
};

/** What to send: everything on the first sync with this account, afterwards
 * only the edits made since the last applied reply. */
export function readPreferenceChange(
  accountId: string,
): z.input<typeof preferenceChange> {
  const baseline = readBaseline(accountId);
  return {
    ...diffPreferences(baseline ?? EMPTY, readLocal(baseline ?? EMPTY)),
    initial: !baseline,
  };
}

const serializeAreas = (incoming: AccountPreferences["areas"]) => {
  const saved = readSavedAreas();
  const ids = new Map(saved.areas.map((area) => [areaKey(area), area.id]));
  const active = saved.areas.find((area) => area.id === saved.activeId);
  if (active) ids.set(areaKey(active), active.id);
  let lastId = Math.max(0, ...ids.values());
  const areas = incoming.map((area) => ({
    ...area,
    radiusKm: clampRadius(area.radiusKm),
    id: ids.get(areaKey(area)) ?? ++lastId,
  }));
  const activeId = areas.find((area) => area.id === active?.id)?.id ?? null;
  return JSON.stringify({ areas, activeId });
};

/** Applies the account's preferences after it accepted `sent`. Edits made
 * while the request ran are kept and are part of the next change. Throws
 * without moving the baseline if the reply is invalid or can't be stored. */
export function applyPreferences(
  accountId: string,
  sent: ReturnType<typeof readPreferenceChange>,
  remote: unknown,
): void {
  const baseline = readBaseline(accountId);
  // Sync was turned off or another tab finished the first sync meanwhile.
  if (sent.initial !== !baseline) return;
  const preferences = accountPreferences.parse(remote);
  const before = mergePreferences(baseline ?? EMPTY, sent);
  const next = mergePreferences(
    preferences,
    diffPreferences(before, readLocal(before)),
  );
  const cinemas = (choice: "pin" | "exclude") =>
    JSON.stringify(
      next.cinemas
        .filter((cinema) => cinema.choice === choice)
        .map(({ id, name }) => ({ id, name })),
    );
  // The baseline goes last. If it were stored without the preferences, the
  // old local values would look like new edits and overwrite the account.
  replacePreferences({
    [SAVED_AREAS_KEY]: serializeAreas(next.areas),
    [PINS_KEY]: cinemas("pin"),
    [EXCLUSIONS_KEY]: cinemas("exclude"),
    [GENRES_KEY]: JSON.stringify(next.genres),
    ...Object.fromEntries(
      Object.entries(next.values).map(([name, value]) => [
        VALUE_KEYS[name as keyof typeof VALUE_KEYS],
        value,
      ]),
    ),
    [SYNC_KEY]: JSON.stringify({ accountId, preferences }),
  });
}

/** Forgets what was synced; the preferences stay in this browser. */
export function clearPreferenceSync(): void {
  try {
    localStorage.removeItem(SYNC_KEY);
  } catch {
    // Without storage there is no baseline.
  }
}
