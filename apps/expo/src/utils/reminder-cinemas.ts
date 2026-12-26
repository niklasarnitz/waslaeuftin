import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { create } from "zustand";

import { trpc } from "@waslaeuftin/expo/utils/api";
import { useDeviceStore } from "@waslaeuftin/expo/utils/device";
import { useFavoritesStore } from "@waslaeuftin/expo/utils/favorites";
import { useLocationStore } from "@waslaeuftin/expo/utils/location";
import { useScheduleToday } from "@waslaeuftin/expo/utils/schedule";
import { useSettingsStore } from "@waslaeuftin/expo/utils/settings";

const useProfileSyncState = create<{
  failed: boolean;
  revision: number;
  pending: number;
  syncedPayload: string | null;
}>(() => ({
  failed: false,
  revision: 0,
  pending: 0,
  syncedPayload: null,
}));

export function useReminderCinemas() {
  const coords = useLocationStore((state) => state.cachedCoords);
  const radius = useSettingsStore((state) => state.searchRadiusKm);
  const allFavoriteCinemaIds = useFavoritesStore(
    (state) => state.favoriteCinemaIds,
  );
  const favoriteCinemaIds = allFavoriteCinemaIds.slice(0, 200);
  const favoriteCinemaNames = useFavoritesStore(
    (state) => state.favoriteCinemaNames,
  );
  const date = useScheduleToday();
  // Include cinemas without today's programme; do not derive the profile from movies.
  const nearby = useQuery(
    trpc.cinemas.getNearbyCinemas.queryOptions(
      {
        latitude: coords?.latitude ?? 0,
        longitude: coords?.longitude ?? 0,
        maxDistanceKm: radius,
        date,
      },
      { enabled: !!coords },
    ),
  );
  const cinemas = useMemo(
    () => (coords ? (nearby.data ?? []).slice(0, 200) : []),
    [coords, nearby.data],
  );
  const cinemaIds = cinemas.map((cinema) => cinema.id);
  const syncState = useProfileSyncState();
  const selectionKey = JSON.stringify({
    cinemaIds:
      coords && (nearby.isPending || nearby.isError) ? undefined : cinemaIds,
    favoriteCinemaIds,
  });
  const names = new Map(cinemas.map((cinema) => [cinema.id, cinema.name]));
  for (const id of favoriteCinemaIds) {
    names.set(
      id,
      names.get(id) ?? favoriteCinemaNames[id] ?? `Favorit (Kino ${id})`,
    );
  }
  return {
    cinemaIds,
    favoriteCinemaIds,
    names: [...names.values()],
    isLoading: !!coords && nearby.isPending,
    isError: !!coords && nearby.isError,
    selectionKey,
    syncError: syncState.failed,
    syncPending:
      syncState.pending > 0 || syncState.syncedPayload !== selectionKey,
    updatedAt: nearby.dataUpdatedAt,
    retry: () => {
      useProfileSyncState.setState((state) => ({
        revision: state.revision + 1,
      }));
      if (coords) void nearby.refetch();
    },
  };
}

// Mount exactly once in the root, independent of the selected home tab or date.
export function useSyncReminderCinemas() {
  const deviceId = useDeviceStore((state) => state.deviceId);
  const revision = useProfileSyncState((state) => state.revision);
  const profile = useReminderCinemas();
  const { mutate } = useMutation(
    trpc.devices.reportNearbyCinemas.mutationOptions({
      retry: 3,
      scope: { id: "reminder-profile" },
      onMutate: () =>
        useProfileSyncState.setState((state) => ({
          pending: state.pending + 1,
        })),
      onSettled: () =>
        useProfileSyncState.setState((state) => ({
          pending: state.pending - 1,
        })),
      onSuccess: (_data, variables) =>
        useProfileSyncState.setState({
          failed: false,
          syncedPayload: JSON.stringify({
            cinemaIds: variables.cinemaIds,
            favoriteCinemaIds: variables.favoriteCinemaIds,
          }),
        }),
      onError: () => useProfileSyncState.setState({ failed: true }),
    }),
  );
  const payload = profile.selectionKey;
  useEffect(() => {
    if (!deviceId || profile.isLoading) return;
    const selection = JSON.parse(payload) as {
      cinemaIds?: number[];
      favoriteCinemaIds: number[];
    };
    const sync = () => mutate({ deviceId, ...selection });
    sync();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") sync();
    });
    return () => subscription.remove();
  }, [
    deviceId,
    payload,
    profile.isLoading,
    profile.updatedAt,
    revision,
    mutate,
  ]);
}
