import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  View,
} from "react-native";
import * as Location from "expo-location";
import { useQuery } from "@tanstack/react-query";

import { ReminderStatus } from "@waslaeuftin/expo/components/reminder-status";
import { UpcomingMovieCard } from "@waslaeuftin/expo/components/upcoming-movie-card";
import { useTrackMobileScreen } from "@waslaeuftin/expo/utils/analytics";
import { trpc } from "@waslaeuftin/expo/utils/api";
import { useLocationStore } from "@waslaeuftin/expo/utils/location";
import { useRefresh } from "@waslaeuftin/expo/utils/refresh";
import { usePrimaryColor } from "@waslaeuftin/expo/utils/theme";
import { useReminders } from "@waslaeuftin/expo/utils/use-reminders";

export default function UpcomingScreen() {
  const primaryColor = usePrimaryColor();
  const { refreshing, onRefresh } = useRefresh();
  useTrackMobileScreen("upcoming");
  const cachedCoords = useLocationStore((state) => state.cachedCoords);
  const [region, setRegion] = useState("DE");
  const {
    isReminded,
    toggle,
    isError,
    retry,
    isPending,
    mutationError,
    profile,
  } = useReminders();

  // Derive the TMDB region from the user's position so the upcoming list is
  // localized (DE/AT). Falls back to "DE".
  useEffect(() => {
    if (!cachedCoords) return;
    const state = { cancelled: false };
    void (async () => {
      try {
        const results = await Location.reverseGeocodeAsync(cachedCoords);
        const iso = results[0]?.isoCountryCode;
        if (iso && !state.cancelled) setRegion(iso.toUpperCase());
      } catch (error) {
        console.error("Reverse geocode failed", error);
      }
    })();
    return () => {
      state.cancelled = true;
    };
  }, [cachedCoords]);

  const upcomingQuery = useQuery(
    trpc.devices.getUpcomingMovies.queryOptions({ region }),
  );
  const movies = upcomingQuery.data ?? [];

  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      className="bg-background"
      contentContainerStyle={{ padding: 16 }}
      data={movies}
      ListHeaderComponent={
        <ReminderStatus
          names={profile.names}
          isLoading={profile.isLoading || profile.syncPending}
          isError={isError || profile.isError || profile.syncError}
          isPending={isPending}
          mutationError={mutationError}
          onRetry={() => {
            void retry();
            profile.retry();
          }}
        />
      }
      keyExtractor={(movie) => String(movie.tmdbMovieId)}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={primaryColor}
        />
      }
      renderItem={({ item }) => (
        <UpcomingMovieCard
          movie={{
            tmdbMovieId: item.tmdbMovieId,
            title: item.title,
            posterUrl: item.posterUrl,
            releaseDate: item.releaseDate,
            overview: item.overview,
          }}
          isReminded={isReminded(item.tmdbMovieId)}
          isPending={isPending}
          onToggleReminder={() =>
            toggle({
              tmdbMovieId: item.tmdbMovieId,
              title: item.title,
              posterPath: item.posterPath,
            })
          }
        />
      )}
      ListEmptyComponent={
        upcomingQuery.isLoading ? (
          <View className="items-center justify-center py-12">
            <ActivityIndicator color={primaryColor} size="small" />
            <Text className="text-muted-foreground mt-2 text-xs font-medium">
              Lade kommende Filme...
            </Text>
          </View>
        ) : upcomingQuery.isError ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void upcomingQuery.refetch()}
            className="p-4"
          >
            <Text className="text-primary">
              Kommende Filme konnten nicht geladen werden. Erneut versuchen.
            </Text>
          </Pressable>
        ) : (
          <View className="bg-muted border-border/40 items-center justify-center rounded-xl border p-4">
            <Text className="text-muted-foreground text-xs italic">
              Aktuell keine kommenden Filme gefunden.
            </Text>
          </View>
        )
      }
    />
  );
}
