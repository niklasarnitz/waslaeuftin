import "expo-sqlite/localStorage/install";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

declare const localStorage: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

interface FavoritesState {
  favoriteCinemaIds: number[];
  favoriteCinemaNames: Record<number, string>;
  toggleFavoriteCinema: (id: number, name?: string) => void;
  isFavoriteCinema: (id: number) => boolean;
}

export const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set, get) => ({
      favoriteCinemaIds: [],
      favoriteCinemaNames: {},
      toggleFavoriteCinema: (id, name) => {
        const current = get().favoriteCinemaIds;
        const exists = current.includes(id);
        const next = exists
          ? current.filter((x) => x !== id)
          : [...current, id];
        set({
          favoriteCinemaIds: next,
          favoriteCinemaNames: name
            ? { ...get().favoriteCinemaNames, [id]: name }
            : get().favoriteCinemaNames,
        });
      },
      isFavoriteCinema: (id) => get().favoriteCinemaIds.includes(id),
    }),
    {
      name: "waslaeuftin_favorites",
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
