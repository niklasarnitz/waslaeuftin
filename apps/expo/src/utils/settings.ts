import "expo-sqlite/localStorage/install";

import { useEffect } from "react";
import { AppState } from "react-native";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { UpcomingRegion } from "@waslaeuftin/expo/utils/upcoming-region";

declare const localStorage: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export const SEARCH_RADIUS_OPTIONS = [5, 10, 25, 50, 100] as const;
export const DEFAULT_SEARCH_RADIUS_KM = 25;

export type SortByOption = "popularity" | "name";
export type LanguagePreference = "system" | "de" | "en";
export type UpcomingCountryPreference = "auto" | UpcomingRegion;

export function resolveEnglish(
  language: LanguagePreference,
  systemLocale = Intl.DateTimeFormat().resolvedOptions().locale,
): boolean {
  return (
    language === "en" ||
    (language === "system" && /^en(?:[-_]|$)/i.test(systemLocale))
  );
}

interface SettingsState {
  language: LanguagePreference;
  setLanguage: (language: LanguagePreference) => void;
  upcomingCountry: UpcomingCountryPreference;
  setUpcomingCountry: (country: UpcomingCountryPreference) => void;
  searchRadiusKm: number;
  setSearchRadiusKm: (km: number) => void;
  lastViewMode: "nearby" | "favorites";
  setLastViewMode: (mode: "nearby" | "favorites") => void;
  sortBy: SortByOption;
  setSortBy: (sortBy: SortByOption) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      language: "system",
      setLanguage: (language) => set({ language }),
      upcomingCountry: "auto",
      setUpcomingCountry: (upcomingCountry) => set({ upcomingCountry }),
      searchRadiusKm: DEFAULT_SEARCH_RADIUS_KM,
      setSearchRadiusKm: (km) => set({ searchRadiusKm: km }),
      lastViewMode: "nearby",
      setLastViewMode: (mode) => set({ lastViewMode: mode }),
      sortBy: "popularity",
      setSortBy: (sortBy) => set({ sortBy }),
    }),
    {
      name: "waslaeuftin_settings",
      storage: createJSONStorage(() => localStorage),
    },
  ),
);

// Read Intl once per foreground transition, not once per showing on a list.
const systemLocale = () => Intl.DateTimeFormat().resolvedOptions().locale;
const useDeviceLocale = create<string>()(systemLocale);

export function useSyncDeviceLocale() {
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") useDeviceLocale.setState(systemLocale());
    });
    return () => subscription.remove();
  }, []);
}

export function useEnglish(): boolean {
  const language = useSettingsStore((state) => state.language);
  const locale = useDeviceLocale((value) => value);
  return resolveEnglish(language, locale);
}

export function getEnglish(): boolean {
  return resolveEnglish(useSettingsStore.getState().language);
}
