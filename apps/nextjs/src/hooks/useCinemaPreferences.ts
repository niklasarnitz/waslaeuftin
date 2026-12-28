"use client";

import { useMemo, useSyncExternalStore } from "react";

import type { ProgrammePreferences } from "@waslaeuftin/helpers/programmePreferences";
import { LANGUAGES } from "@waslaeuftin/helpers/accountPreferences";
import { PREFERENCE_VALUE_KEYS } from "@waslaeuftin/helpers/preferenceStorageKeys";
import { FORMATS } from "@waslaeuftin/helpers/programmePreferences";
import {
  readPreference,
  subscribePreferences,
  useStoredPreference,
  writePreferences,
} from "@waslaeuftin/hooks/useStoredPreference";

export const PINS_KEY = "waslaeuftin_pinned_cinemas";
export const EXCLUSIONS_KEY = "waslaeuftin_excluded_cinemas";

/** The name is stored too, so that a cinema outside the current listing can
 * still be shown and restored.
 */
export interface CinemaChoice {
  id: number;
  name: string;
}

const isCinemaChoice = (value: unknown): value is CinemaChoice =>
  typeof value === "object" &&
  value !== null &&
  "id" in value &&
  Number.isSafeInteger(value.id) &&
  "name" in value &&
  typeof value.name === "string";

const parseList = (raw: string | null): CinemaChoice[] => {
  try {
    const stored: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(stored) ? stored.filter(isCinemaChoice) : [];
  } catch {
    // Damaged storage counts as empty.
    return [];
  }
};

const includes = (choices: CinemaChoice[], id: number) =>
  choices.some((choice) => choice.id === id);

const parse = (rawPins: string | null, rawExclusions: string | null) => {
  const exclusions = parseList(rawExclusions);
  return {
    exclusions,
    pins: parseList(rawPins).filter((pin) => !includes(exclusions, pin.id)),
  };
};

const readRawPins = () => readPreference(PINS_KEY);
const readRawExclusions = () => readPreference(EXCLUSIONS_KEY);
const readNothing = () => null;

export const readCinemaChoices = () =>
  parse(readRawPins(), readRawExclusions());

/** Adds the cinema to one list and takes it off the other, or only removes it
 * if it was already there.
 */
const toggle = (list: "pins" | "exclusions", { id, name }: CinemaChoice) => {
  const choices = readCinemaChoices();
  const wasChosen = includes(choices[list], id);
  const without = {
    pins: choices.pins.filter((choice) => choice.id !== id),
    exclusions: choices.exclusions.filter((choice) => choice.id !== id),
  };
  if (!wasChosen) without[list].push({ id, name });
  writePreferences({
    [PINS_KEY]: JSON.stringify(without.pins),
    [EXCLUSIONS_KEY]: JSON.stringify(without.exclusions),
  });
};

export const togglePin = (cinema: CinemaChoice) => toggle("pins", cinema);
export const toggleExclusion = (cinema: CinemaChoice) =>
  toggle("exclusions", cinema);

/** Preferred version, pinned and excluded cinemas of this browser; the cinema
 * lists are empty while rendering on the server. A cinema is never both pinned
 * and excluded.
 */
export function useCinemaPreferences() {
  const [format, setFormat] = useStoredPreference(
    PREFERENCE_VALUE_KEYS.format,
    FORMATS,
  );
  const [language, setLanguage] = useStoredPreference(
    PREFERENCE_VALUE_KEYS.language,
    LANGUAGES,
  );
  const rawPins = useSyncExternalStore(
    subscribePreferences,
    readRawPins,
    readNothing,
  );
  const rawExclusions = useSyncExternalStore(
    subscribePreferences,
    readRawExclusions,
    readNothing,
  );
  const { pins, exclusions } = useMemo(
    () => parse(rawPins, rawExclusions),
    [rawPins, rawExclusions],
  );
  const preferences: ProgrammePreferences = useMemo(
    () => ({ language, format, pinnedIds: pins.map((pin) => pin.id) }),
    [language, format, pins],
  );

  return {
    preferences,
    pins,
    exclusions,
    setLanguage,
    setFormat,
    togglePin,
    toggleExclusion,
  };
}
