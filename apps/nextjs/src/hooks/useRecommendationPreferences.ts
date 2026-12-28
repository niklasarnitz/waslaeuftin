"use client";

import { useMemo, useSyncExternalStore } from "react";

import { RECOMMENDATION_SOURCES } from "@waslaeuftin/helpers/accountPreferences";
import {
  isPreferenceUnsaved,
  readPreference,
  subscribePreferences,
  useStoredPreference,
  writePreferences,
} from "@waslaeuftin/hooks/useStoredPreference";

export const GENRES_KEY = "waslaeuftin_favorite_genres";

const parse = (raw: string | null) => {
  try {
    const stored: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(stored)
      ? stored.filter((genre): genre is string => typeof genre === "string")
      : [];
  } catch {
    // Damaged storage counts as empty.
    return [];
  }
};

const saveGenres = (genres: string[]) =>
  writePreferences({ [GENRES_KEY]: JSON.stringify(genres) });

export function useRecommendationPreferences() {
  const [source, setSource] = useStoredPreference(
    "waslaeuftin_recommendation_source",
    RECOMMENDATION_SOURCES,
  );
  const raw = useSyncExternalStore(
    subscribePreferences,
    () => readPreference(GENRES_KEY),
    () => null,
  );
  const temporary = useSyncExternalStore(
    subscribePreferences,
    () => isPreferenceUnsaved(GENRES_KEY),
    () => false,
  );
  const favorites = useMemo(() => parse(raw), [raw]);
  return { source, setSource, favorites, saveGenres, temporary };
}
