"use client";

import { useMemo, useSyncExternalStore } from "react";

import {
  MAX_RADIUS_KM,
  MIN_RADIUS_KM,
} from "@waslaeuftin/helpers/accountPreferences";
import {
  readPreference,
  subscribePreferences,
  writePreferences,
} from "@waslaeuftin/hooks/useStoredPreference";

export { MAX_RADIUS_KM, MIN_RADIUS_KM };
export const DEFAULT_RADIUS_KM = 20;
export const SAVED_AREAS_KEY = "waslaeuftin_areas";

/** A named area around a city centre. The coordinates always come from the
 * city directory, never from the device.
 */
export interface SavedArea {
  id: number;
  name: string;
  cityName: string;
  latitude: number;
  longitude: number;
  radiusKm: number;
}

interface SavedAreas {
  areas: SavedArea[];
  activeId: number | null;
}

export const clampRadius = (radius: number) =>
  Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, radius));

const isSavedArea = (value: unknown): value is SavedArea => {
  if (typeof value !== "object" || value === null) return false;
  const area = value as Partial<Record<keyof SavedArea, unknown>>;
  return (
    Number.isInteger(area.id) &&
    typeof area.name === "string" &&
    area.name !== "" &&
    typeof area.cityName === "string" &&
    typeof area.latitude === "number" &&
    Math.abs(area.latitude) <= 90 &&
    typeof area.longitude === "number" &&
    Math.abs(area.longitude) <= 180 &&
    typeof area.radiusKm === "number"
  );
};

const parse = (raw: string | null): SavedAreas => {
  let stored: Partial<Record<keyof SavedAreas, unknown>> | null = null;
  try {
    stored = JSON.parse(raw ?? "null") as Partial<
      Record<keyof SavedAreas, unknown>
    > | null;
  } catch {
    // Damaged storage counts as empty.
  }
  const areas = (Array.isArray(stored?.areas) ? stored.areas : [])
    .filter(isSavedArea)
    .map((area) => ({ ...area, radiusKm: clampRadius(area.radiusKm) }));
  return {
    areas,
    activeId: areas.find((area) => area.id === stored?.activeId)?.id ?? null,
  };
};

const readRaw = () => readPreference(SAVED_AREAS_KEY);

const update = (change: (saved: SavedAreas) => SavedAreas, synced = true) =>
  writePreferences(
    { [SAVED_AREAS_KEY]: JSON.stringify(change(readSavedAreas())) },
    synced,
  );

export const readSavedAreas = () => parse(readRaw());

/** Saves the area and makes it the active one. */
export const addArea = (area: Omit<SavedArea, "id">) =>
  update(({ areas }) => {
    const id = Math.max(0, ...areas.map((saved) => saved.id)) + 1;
    return { areas: [...areas, { ...area, id }], activeId: id };
  });

/** `null` leaves the saved areas, for example for the live location. The
 * selection belongs to this browser and is not synced. */
export const selectArea = (activeId: number | null) =>
  update((saved) => ({ ...saved, activeId }), false);

export const setAreaRadius = (id: number, radiusKm: number) =>
  update((saved) => ({
    ...saved,
    areas: saved.areas.map((area) =>
      area.id === id ? { ...area, radiusKm: clampRadius(radiusKm) } : area,
    ),
  }));

export const removeArea = (id: number) =>
  update((saved) => ({
    areas: saved.areas.filter((area) => area.id !== id),
    activeId: saved.activeId === id ? null : saved.activeId,
  }));

/** The areas saved in this browser; empty while rendering on the server. */
export function useSavedAreas() {
  const raw = useSyncExternalStore(subscribePreferences, readRaw, () => null);
  return useMemo(() => {
    const { areas, activeId } = parse(raw);
    return {
      areas,
      activeArea: areas.find((area) => area.id === activeId) ?? null,
    };
  }, [raw]);
}
