import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams, useNavigation } from "expo-router";
import { useQuery } from "@tanstack/react-query";

import { groupMoviesByTitle } from "@waslaeuftin/core";
import { AppIcon } from "@waslaeuftin/expo/components/app-icon";
import { DatePickerBar } from "@waslaeuftin/expo/components/date-picker-bar";
import { MovieCard } from "@waslaeuftin/expo/components/movie-card";
import { useTrackCinemaView } from "@waslaeuftin/expo/utils/analytics";
import { trpc } from "@waslaeuftin/expo/utils/api";
import { useFavoritesStore } from "@waslaeuftin/expo/utils/favorites";
import { useRefresh } from "@waslaeuftin/expo/utils/refresh";
import { useScheduleSelection } from "@waslaeuftin/expo/utils/schedule";
import { useEnglish, useSettingsStore } from "@waslaeuftin/expo/utils/settings";
import { usePrimaryColor } from "@waslaeuftin/expo/utils/theme";

export default function CinemaScreen() {
  const navigation = useNavigation();
  const primaryColor = usePrimaryColor();
  const { refreshing, onRefresh } = useRefresh();
  const { cinemaSlug, cinemaId, date, name } = useLocalSearchParams<{
    cinemaSlug: string;
    cinemaId?: string;
    date?: string;
    name?: string;
  }>();
  useTrackCinemaView(cinemaSlug);

  const favoriteCinemaIds = useFavoritesStore((s) => s.favoriteCinemaIds);
  const toggleFavoriteCinema = useFavoritesStore((s) => s.toggleFavoriteCinema);

  const [country, setCountry] = useState("GERMANY");
  const english = useEnglish();
  const [selectedDate, setSelectedDate] = useScheduleSelection(date, country);

  const cinemaQuery = useQuery(
    trpc.cinemas.getCinemaBySlug.queryOptions({
      cinemaSlug,
      cinemaId:
        Number.isSafeInteger(Number(cinemaId)) && Number(cinemaId) > 0
          ? Number(cinemaId)
          : undefined,
      date: selectedDate,
    }),
  );

  const cinema = cinemaQuery.data;
  const programmeCountry =
    cinema?.country === "IRELAND"
      ? "IRELAND"
      : cinema?.country === "UNITED_KINGDOM"
        ? "UNITED_KINGDOM"
        : cinema?.country === "AUSTRIA"
          ? "AUSTRIA"
          : "GERMANY";
  if (cinema && programmeCountry !== country) setCountry(programmeCountry);
  const isFavorite = cinema ? favoriteCinemaIds.includes(cinema.id) : false;

  // Set title: immediately from name / slug, then from real data, and add favorite button
  useEffect(() => {
    if (!cinemaSlug) return;
    const initial =
      name ??
      cinemaSlug
        .split("-")
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
    navigation.setOptions({
      title: cinema?.name ?? initial,
      headerRight: cinema
        ? () => (
            <Pressable
              onPress={() => toggleFavoriteCinema(cinema.id, cinema.name)}
              accessibilityRole="button"
              accessibilityLabel={
                isFavorite
                  ? english
                    ? "Remove cinema from favourites"
                    : "Kino aus Favoriten entfernen"
                  : english
                    ? "Add cinema to favourites"
                    : "Kino zu Favoriten hinzufügen"
              }
              accessibilityState={{ selected: isFavorite }}
              hitSlop={12}
              className="p-1"
            >
              <AppIcon
                name={isFavorite ? "star.fill" : "star"}
                tintColor={primaryColor}
                size={22}
              />
            </Pressable>
          )
        : undefined,
    });
  }, [
    cinema,
    cinemaSlug,
    name,
    navigation,
    isFavorite,
    toggleFavoriteCinema,
    primaryColor,
    english,
  ]);

  const sortBy = useSettingsStore((s) => s.sortBy);

  const groupedMovies = React.useMemo(() => {
    return cinema
      ? groupMoviesByTitle([cinema], { filterPastShowings: false, sortBy })
      : [];
  }, [cinema, sortBy]);

  const isLoading = cinemaQuery.isLoading;

  return (
    <View className="bg-background flex-1">
      <DatePickerBar
        country={country}
        selectedDate={selectedDate}
        onChange={setSelectedDate}
      />

      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={primaryColor} size="large" />
        </View>
      ) : cinema ? (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={primaryColor}
            />
          }
        >
          {groupedMovies.length > 0 ? (
            groupedMovies.map((movie) => (
              <MovieCard
                key={movie.movieId}
                movie={movie}
                date={selectedDate}
                hideCinemaHeader={true}
              />
            ))
          ) : (
            <View className="items-center justify-center py-8">
              <Text className="text-muted-foreground text-sm italic">
                {english
                  ? "No showings found for this date."
                  : "Keine Vorstellungen für dieses Datum gefunden."}
              </Text>
            </View>
          )}
        </ScrollView>
      ) : (
        <View className="flex-1 items-center justify-center p-6">
          <Text className="text-foreground text-base font-semibold">
            {english ? "Cinema not found" : "Kino nicht gefunden"}
          </Text>
          <Text className="text-muted-foreground mt-1 text-center text-xs">
            {english
              ? "The requested cinema or programme could not be loaded."
              : "Das angeforderte Kino oder der Spielplan konnte nicht geladen werden."}
          </Text>
        </View>
      )}
    </View>
  );
}
