import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  View,
} from "react-native";
import * as Location from "expo-location";
import { useFocusEffect } from "expo-router";
import { useQuery } from "@tanstack/react-query";

import { ReminderStatus } from "@waslaeuftin/expo/components/reminder-status";
import { UpcomingMovieCard } from "@waslaeuftin/expo/components/upcoming-movie-card";
import { useTrackMobileScreen } from "@waslaeuftin/expo/utils/analytics";
import { trpc } from "@waslaeuftin/expo/utils/api";
import { useRefresh } from "@waslaeuftin/expo/utils/refresh";
import { useEnglish, useSettingsStore } from "@waslaeuftin/expo/utils/settings";
import { usePrimaryColor } from "@waslaeuftin/expo/utils/theme";
import { upcomingRegion } from "@waslaeuftin/expo/utils/upcoming-region";
import { useReminders } from "@waslaeuftin/expo/utils/use-reminders";

async function currentCountry() {
  const permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted) return;
  const position =
    (await Location.getLastKnownPositionAsync({ maxAge: 300_000 })) ??
    (await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    }));
  const addresses = await Location.reverseGeocodeAsync(position.coords);
  return addresses[0]?.isoCountryCode;
}

export default function UpcomingScreen() {
  const primaryColor = usePrimaryColor();
  const { refreshing, onRefresh } = useRefresh();
  useTrackMobileScreen("upcoming");
  const selection = useSettingsStore((s) => s.upcomingCountry);
  const [detected, setDetected] = useState<string>();
  const english = useEnglish();
  const region = selection === "auto" ? detected : selection;
  const {
    isReminded,
    toggle,
    isError,
    retry,
    isPending,
    mutationError,
    profile,
  } = useReminders();

  useFocusEffect(
    useCallback(() => {
      if (selection !== "auto") return;
      let generation = 0;
      let timer: ReturnType<typeof setTimeout>;
      const update = () => {
        const request = ++generation;
        const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
        const apply = (country?: string | null) => {
          if (request !== generation) return;
          clearTimeout(timer);
          setDetected(upcomingRegion(country, locale, timeZone));
        };
        // Allow a slow GPS fix to improve the fallback without blocking the list.
        clearTimeout(timer);
        timer = setTimeout(apply, 5000);
        void currentCountry().then(apply, () => apply());
      };
      update();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") update();
      });
      return () => {
        generation++;
        clearTimeout(timer);
        subscription.remove();
      };
    }, [selection]),
  );

  const upcomingQuery = useQuery(
    trpc.devices.getUpcomingMovies.queryOptions(
      { region, language: english ? "en" : "de" },
      { enabled: !!region },
    ),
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
          english={english}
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
          english={english}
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
        !region || upcomingQuery.isLoading ? (
          <View className="items-center justify-center py-12">
            <ActivityIndicator color={primaryColor} size="small" />
            <Text className="text-muted-foreground mt-2 text-xs font-medium">
              {english ? "Loading upcoming films…" : "Lade kommende Filme..."}
            </Text>
          </View>
        ) : upcomingQuery.isError ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void upcomingQuery.refetch()}
            className="p-4"
          >
            <Text className="text-primary">
              {english
                ? "Could not load upcoming films. Try again."
                : "Kommende Filme konnten nicht geladen werden. Erneut versuchen."}
            </Text>
          </Pressable>
        ) : (
          <View className="bg-muted border-border/40 items-center justify-center rounded-xl border p-4">
            <Text className="text-muted-foreground text-xs italic">
              {english
                ? "No upcoming films currently found."
                : "Aktuell keine kommenden Filme gefunden."}
            </Text>
          </View>
        )
      }
    />
  );
}
