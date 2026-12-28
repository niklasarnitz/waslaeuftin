import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  Text,
  View,
} from "react-native";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import { Host } from "@expo/ui";
import { Text as NativeText, Picker } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { useQuery } from "@tanstack/react-query";

import type {
  ListingMovieCard as GroupedMovie,
  ShowingFilterOptions,
} from "@waslaeuftin/core";
import {
  createScheduleDate,
  groupMoviesByTitle,
  isShowingMatchingFilters,
} from "@waslaeuftin/core";
import { getScheduleTimeZone } from "@waslaeuftin/core/date";
import { AppIcon } from "@waslaeuftin/expo/components/app-icon";
import { DatePickerBar } from "@waslaeuftin/expo/components/date-picker-bar";
import { MovieCard } from "@waslaeuftin/expo/components/movie-card";
import { SettingsModal } from "@waslaeuftin/expo/components/settings-modal";
import { ShowingFilterBar } from "@waslaeuftin/expo/components/showing-filter-bar";
import {
  trackMobileEvent,
  useTrackMobileScreen,
} from "@waslaeuftin/expo/utils/analytics";
import { queryClient, trpc } from "@waslaeuftin/expo/utils/api";
import { useFavoritesStore } from "@waslaeuftin/expo/utils/favorites";
import { useLocationStore } from "@waslaeuftin/expo/utils/location";
import { useRefresh } from "@waslaeuftin/expo/utils/refresh";
import {
  scheduleDateKey,
  useScheduleSelection,
} from "@waslaeuftin/expo/utils/schedule";
import { useEnglish, useSettingsStore } from "@waslaeuftin/expo/utils/settings";
import { usePrimaryColor } from "@waslaeuftin/expo/utils/theme";

const POPULAR_CITIES = [
  { name: "Berlin", slug: "berlin" },
  { name: "München", slug: "muenchen" },
  { name: "Hamburg", slug: "hamburg" },
  { name: "Köln", slug: "koeln" },
  { name: "Frankfurt", slug: "frankfurt-am-main" },
  { name: "Stuttgart", slug: "stuttgart" },
];

export default function HomeIndex() {
  const router = useRouter();
  const primaryColor = usePrimaryColor();
  const { refreshing, onRefresh } = useRefresh();
  useTrackMobileScreen("home");
  const [country, setCountry] = useState("GERMANY");
  const timeZone = getScheduleTimeZone(country);
  const english = useEnglish();
  const [selectedDate, setSelectedDate] = useScheduleSelection(
    undefined,
    country,
  );
  const [filters, setFilters] = useState<ShowingFilterOptions>({
    selectedTags: [],
    timeWindow: "all",
  });
  const [settingsVisible, setSettingsVisible] = useState(false);
  const viewMode = useSettingsStore((s) => s.lastViewMode);
  const setViewMode = useSettingsStore((s) => s.setLastViewMode);
  const sortBy = useSettingsStore((s) => s.sortBy);
  const setSortBy = useSettingsStore((s) => s.setSortBy);

  const searchRadiusKm = useSettingsStore((s) => s.searchRadiusKm);

  // Cached coords are available immediately from the persisted store
  const cachedCoords = useLocationStore((s) => s.cachedCoords);
  const setStoredCoords = useLocationStore((s) => s.setCoords);
  const clearCoords = useLocationStore((s) => s.clearCoords);

  // Only show "loading" spinner when there is no cached location yet
  const [locationLoading, setLocationLoading] = useState(!cachedCoords);
  const [locationError, setLocationError] = useState(false);

  // coords used for queries = cached value (updated in-place when OS responds)
  const coords = cachedCoords;

  // Request fresh location from OS; update store & local state when it arrives
  const requestLocation = async () => {
    setLocationLoading(!coords); // only show spinner if we have nothing cached
    setLocationError(false);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== Location.PermissionStatus.GRANTED) {
        trackMobileEvent({
          name: "mobile-location-permission-result",
          screen: "home",
          result: "denied",
        });
        clearCoords();
        setLocationError(true);
        setLocationLoading(false);
        return;
      }
      trackMobileEvent({
        name: "mobile-location-permission-result",
        screen: "home",
        result: "granted",
      });
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const fresh = {
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
      };
      setStoredCoords(fresh); // persist for next launch
    } catch (err) {
      console.error("Error getting location", err);
      trackMobileEvent({
        name: "mobile-location-permission-result",
        screen: "home",
        result: "error",
      });
      if (!coords) setLocationError(true);
    } finally {
      setLocationLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void requestLocation();
    }, 0);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void Location.getForegroundPermissionsAsync()
        .then(({ status }) => {
          if (status !== Location.PermissionStatus.GRANTED) clearCoords();
        })
        .catch(() => undefined);
    });
    return () => subscription.remove();
  }, [clearCoords]);

  // Share the cinema query with the reminder profile, including empty cinemas.
  const nearbyMoviesQuery = useQuery(
    trpc.cinemas.getNearbyCinemas.queryOptions(
      {
        latitude: coords?.latitude ?? 0,
        longitude: coords?.longitude ?? 0,
        maxDistanceKm: searchRadiusKm,
        date: selectedDate,
      },
      {
        enabled: viewMode === "nearby" && !!coords,
      },
    ),
  );

  const favoriteCinemaIds = useFavoritesStore((s) => s.favoriteCinemaIds);

  const favoriteMoviesQuery = useQuery(
    trpc.cinemas.getFavoriteMovies.queryOptions(
      {
        cinemaIds: favoriteCinemaIds,
        date: selectedDate,
      },
      {
        enabled: viewMode === "favorites" && favoriteCinemaIds.length > 0,
      },
    ),
  );

  const isFavoritesMode = viewMode === "favorites";
  const currentQuery = isFavoritesMode
    ? favoriteMoviesQuery
    : nearbyMoviesQuery;
  const groupedMovies = isFavoritesMode
    ? (favoriteMoviesQuery.data ?? [])
    : groupMoviesByTitle(nearbyMoviesQuery.data ?? []);

  const hasCountryContext = isFavoritesMode
    ? !!favoriteMoviesQuery.data?.[0]?.cinemas[0]?.showings[0]
    : !!nearbyMoviesQuery.data?.[0];
  const programmeCountry = isFavoritesMode
    ? favoriteMoviesQuery.data?.[0]?.cinemas[0]?.showings[0]?.timeZone ===
      "Europe/Dublin"
      ? "IRELAND"
      : favoriteMoviesQuery.data?.[0]?.cinemas[0]?.showings[0]?.timeZone ===
          "Europe/London"
        ? "UNITED_KINGDOM"
        : "GERMANY"
    : nearbyMoviesQuery.data?.[0]?.country === "IRELAND"
      ? "IRELAND"
      : nearbyMoviesQuery.data?.[0]?.country === "UNITED_KINGDOM"
        ? "UNITED_KINGDOM"
        : nearbyMoviesQuery.data?.[0]?.country === "AUSTRIA"
          ? "AUSTRIA"
          : "GERMANY";
  if (hasCountryContext && programmeCountry !== country)
    setCountry(programmeCountry);

  // Prefetch tomorrow and the day after in the background once coords are ready.
  // We defer with setTimeout so the current-day query gets priority.
  useEffect(() => {
    if (!coords || viewMode !== "nearby") return;
    const timer = setTimeout(() => {
      const tomorrow = createScheduleDate(1, selectedDate, timeZone);
      const dayAfterTomorrow = createScheduleDate(2, selectedDate, timeZone);

      const prefetchOptions = (date: Date) =>
        trpc.cinemas.getNearbyCinemas.queryOptions({
          latitude: coords.latitude,
          longitude: coords.longitude,
          maxDistanceKm: searchRadiusKm,
          date,
        });

      void queryClient.query(prefetchOptions(tomorrow)).catch(() => undefined);
      void queryClient
        .query(prefetchOptions(dayAfterTomorrow))
        .catch(() => undefined);
    }, 0);
    return () => clearTimeout(timer);
  }, [coords, searchRadiusKm, viewMode, selectedDate, timeZone]);

  const filterMovies = (movies: GroupedMovie[]): GroupedMovie[] => {
    if (filters.selectedTags.length === 0 && filters.timeWindow === "all") {
      return movies;
    }
    return movies
      .map((movie) => {
        const filteredCinemas = movie.cinemas
          .map((entry) => {
            const matchingShowings = entry.showings.filter((s) =>
              isShowingMatchingFilters(
                s.dateTime,
                [...(s.tags ?? []), ...(s.showingAdditionalData ?? [])],
                filters,
                s.timeZone,
              ),
            );
            return { ...entry, showings: matchingShowings };
          })
          .filter((entry) => entry.showings.length > 0);
        return {
          ...movie,
          cinemas: filteredCinemas,
          cinemaEntries: filteredCinemas,
          showingsCount: filteredCinemas.reduce(
            (acc, c) => acc + c.showings.length,
            0,
          ),
        };
      })
      .filter((movie) => movie.cinemas.length > 0);
  };

  const rawDisplayedGroupedMovies = filterMovies(groupedMovies);

  const displayedGroupedMovies = useMemo(() => {
    const list = [...rawDisplayedGroupedMovies];
    return list.sort((left, right) => {
      if (sortBy === "popularity") {
        const leftPop = left.tmdbMetadata?.popularity ?? 0;
        const rightPop = right.tmdbMetadata?.popularity ?? 0;
        if (leftPop !== rightPop) {
          return rightPop - leftPop;
        }
      }
      return left.name.localeCompare(right.name);
    });
  }, [rawDisplayedGroupedMovies, sortBy]);

  const handleCityPress = (citySlug: string) => {
    router.push({
      pathname: "/city/[citySlug]",
      params: { citySlug, date: scheduleDateKey(selectedDate, timeZone) },
    });
  };

  return (
    <>
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        className="bg-background flex-1"
        data={
          currentQuery.isError ||
          (!isFavoritesMode && (locationLoading || locationError || !coords))
            ? []
            : displayedGroupedMovies
        }
        keyExtractor={(movie) => String(movie.movieId)}
        renderItem={({ item }) => (
          <View className="px-4">
            <MovieCard movie={item} date={selectedDate} />
          </View>
        )}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={primaryColor}
          />
        }
        ListHeaderComponent={
          <>
            {/* Date Picker Bar */}
            <DatePickerBar
              country={country}
              selectedDate={selectedDate}
              onChange={setSelectedDate}
            />
            <Text className="text-muted-foreground px-4 py-2 text-xs">
              {english
                ? "For nearby searches, your approximate location is saved on this device and sent to our server. Reminders use your cinema selection, not your coordinates."
                : "Für die Umkreissuche wird dein ungefährer Standort auf diesem Gerät gespeichert und an unseren Server gesendet. Erinnerungen verwenden die Kinoauswahl, nicht deine Koordinaten."}
            </Text>

            {/* Format & Time Filter Bar */}
            <ShowingFilterBar
              english={english}
              filters={filters}
              onChangeFilters={setFilters}
              sortBy={sortBy}
              onChangeSortBy={setSortBy}
            />

            {/* SwiftUI owns the segmented control's selection, motion and accessibility. */}
            {Platform.OS === "ios" ? (
              <Host
                matchContents={{ vertical: true }}
                ignoreSafeArea="all"
                style={{ marginHorizontal: 16, marginTop: 4 }}
              >
                <Picker
                  label={english ? "Cinema selection" : "Kinoauswahl"}
                  selection={viewMode}
                  onSelectionChange={setViewMode}
                  modifiers={[pickerStyle("segmented")]}
                >
                  <NativeText modifiers={[tag("nearby")]}>
                    {english ? "Nearby" : "In deiner Nähe"}
                  </NativeText>
                  <NativeText modifiers={[tag("favorites")]}>
                    {`${english ? "Favourites" : "Favoriten"} (${favoriteCinemaIds.length})`}
                  </NativeText>
                </Picker>
              </Host>
            ) : (
              <View
                className="bg-muted/60 mx-4 mt-2 flex-row rounded-2xl p-1"
                style={{ borderCurve: "continuous" }}
              >
                <Pressable
                  onPress={() => setViewMode("nearby")}
                  className={`flex-1 items-center justify-center rounded-xl py-2 ${
                    viewMode === "nearby" ? "bg-card shadow-sm" : ""
                  }`}
                  style={
                    viewMode === "nearby"
                      ? { borderCurve: "continuous" }
                      : undefined
                  }
                >
                  <Text
                    className={`text-xs font-bold ${
                      viewMode === "nearby"
                        ? "text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    {english ? "Nearby" : "In deiner Nähe"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setViewMode("favorites")}
                  className={`flex-1 items-center justify-center rounded-xl py-2 ${
                    viewMode === "favorites" ? "bg-card shadow-sm" : ""
                  }`}
                  style={
                    viewMode === "favorites"
                      ? { borderCurve: "continuous" }
                      : undefined
                  }
                >
                  <Text
                    className={`text-xs font-bold ${
                      viewMode === "favorites"
                        ? "text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    {english ? "Favourites" : "Favoriten"} (
                    {favoriteCinemaIds.length})
                  </Text>
                </Pressable>
              </View>
            )}

            <View className="gap-6 p-4">
              {/* Cinema Feed Section */}
              <View>
                <View className="mb-3 flex-row items-center justify-between gap-2">
                  <View className="min-w-0 flex-1 flex-row items-center gap-2">
                    <AppIcon
                      name={isFavoritesMode ? "star.fill" : "location.fill"}
                      tintColor={primaryColor}
                      size={18}
                    />
                    <Text
                      numberOfLines={1}
                      className="text-foreground min-w-0 flex-1 text-xl font-bold tracking-tight"
                    >
                      {isFavoritesMode
                        ? english
                          ? "At your favourite cinemas"
                          : "In deinen Lieblingskinos"
                        : english
                          ? "Films near you"
                          : "Filme in deiner Nähe"}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setSettingsVisible(true)}
                    accessibilityRole="button"
                    accessibilityLabel={
                      english
                        ? `Search radius: ${searchRadiusKm} kilometres. Open settings`
                        : `Suchradius: ${searchRadiusKm} Kilometer. Einstellungen öffnen`
                    }
                    style={{ minHeight: 44 }}
                    className="flex-row items-center gap-1 px-1"
                  >
                    <AppIcon
                      name="slider.horizontal.3"
                      tintColor={primaryColor}
                      size={14}
                    />
                    <Text className="text-primary text-xs font-bold tabular-nums">
                      {searchRadiusKm} km
                    </Text>
                  </Pressable>
                </View>

                {currentQuery.isError ? (
                  <Pressable
                    onPress={() => void currentQuery.refetch()}
                    accessibilityRole="button"
                    className="p-4"
                  >
                    <Text className="text-foreground">
                      {english
                        ? "Could not load the programme. Try again."
                        : "Spielplan konnte nicht geladen werden. Erneut versuchen."}
                    </Text>
                  </Pressable>
                ) : isFavoritesMode ? (
                  favoriteCinemaIds.length === 0 ? (
                    <View
                      className="bg-muted/40 border-border/40 items-center justify-center rounded-2xl border p-6"
                      style={{ borderCurve: "continuous" }}
                    >
                      <AppIcon name="star" tintColor={primaryColor} size={28} />
                      <Text className="text-foreground mt-2 text-sm font-semibold">
                        {english
                          ? "No favourites saved"
                          : "Keine Favoriten gespeichert"}
                      </Text>
                      <Text className="text-muted-foreground mt-1 max-w-[260px] text-center text-xs leading-relaxed">
                        {english
                          ? "Search for cities or cinemas and tap the star to save favourites."
                          : "Suche nach Städten oder Kinos und tippe auf das Stern-Symbol, um Favoriten festzulegen."}
                      </Text>
                    </View>
                  ) : favoriteMoviesQuery.isLoading ? (
                    <View className="items-center justify-center py-8">
                      <ActivityIndicator color={primaryColor} size="small" />
                      <Text className="text-muted-foreground mt-2 text-xs font-medium">
                        {english
                          ? "Loading favourite cinemas…"
                          : "Lade Lieblingskinos…"}
                      </Text>
                    </View>
                  ) : displayedGroupedMovies.length > 0 ? null : (
                    <View
                      className="bg-muted/40 border-border/40 items-center justify-center rounded-2xl border p-6"
                      style={{ borderCurve: "continuous" }}
                    >
                      <Text className="text-muted-foreground text-center text-xs italic">
                        {english
                          ? "No showings match this date / filter at your favourite cinemas."
                          : "Keine Vorstellungen für dieses Datum / Filter in deinen Lieblingskinos gefunden."}
                      </Text>
                    </View>
                  )
                ) : // Location / Nearby mode
                locationLoading ? (
                  <View className="items-center justify-center py-8">
                    <ActivityIndicator color={primaryColor} size="small" />
                    <Text className="text-muted-foreground mt-2 text-xs font-medium">
                      {english
                        ? "Finding your location…"
                        : "Bestimme Standort…"}
                    </Text>
                  </View>
                ) : locationError || !coords ? (
                  <View className="bg-muted border-border/40 rounded-xl border p-4">
                    <Text className="text-foreground mb-1 text-sm font-semibold">
                      {english
                        ? "Location access disabled"
                        : "Standortfreigabe inaktiv"}
                    </Text>
                    <Text className="text-muted-foreground mb-3 text-xs leading-relaxed">
                      {english
                        ? "Enable location access to find cinemas near you."
                        : "Aktiviere den Standortzugriff, um Kinos in deiner direkten Umgebung zu finden."}
                    </Text>
                    <Pressable
                      onPress={requestLocation}
                      accessibilityRole="button"
                      style={{ minHeight: 44 }}
                      className="bg-action justify-center self-start rounded-full px-4 py-2"
                    >
                      <Text className="text-xs font-bold text-white">
                        {english ? "Enable location" : "Standort freigeben"}
                      </Text>
                    </Pressable>
                  </View>
                ) : nearbyMoviesQuery.isLoading ? (
                  <View className="items-center justify-center py-8">
                    <ActivityIndicator color={primaryColor} size="small" />
                    <Text className="text-muted-foreground mt-2 text-xs font-medium">
                      {english
                        ? "Finding nearby cinemas…"
                        : "Suche Kinos in der Umgebung…"}
                    </Text>
                  </View>
                ) : displayedGroupedMovies.length > 0 ? null : (
                  <View className="bg-muted border-border/40 items-center justify-center rounded-xl border p-4">
                    <Text className="text-muted-foreground text-xs italic">
                      {english
                        ? `No films or cinemas found within ${searchRadiusKm} km.`
                        : `Keine Filme oder Kinos im Umkreis von ${searchRadiusKm} km gefunden.`}
                    </Text>
                  </View>
                )}
              </View>
            </View>
          </>
        }
        ListFooterComponent={
          <View className="p-4">
            {/* Browse Cities Section */}
            <View className="border-border/20 border-t pt-5">
              <Text className="text-foreground mb-3 text-lg font-bold tracking-tight">
                {english
                  ? "Browse popular cities"
                  : "Beliebte Städte durchsuchen"}
              </Text>
              <View className="flex-row flex-wrap gap-2.5">
                {POPULAR_CITIES.map((city) => (
                  <Pressable
                    key={city.slug}
                    onPress={() => handleCityPress(city.slug)}
                    accessibilityRole="button"
                    className="bg-card active:bg-muted justify-center rounded-2xl px-4 py-2.5"
                    style={{ borderCurve: "continuous", minHeight: 44 }}
                  >
                    <Text className="text-foreground text-sm font-semibold">
                      {city.name}
                    </Text>
                  </Pressable>
                ))}
                <Pressable
                  onPress={() => router.navigate("/(search)")}
                  accessibilityRole="button"
                  className="bg-card active:bg-muted justify-center rounded-2xl px-4 py-2.5"
                  style={{ borderCurve: "continuous", minHeight: 44 }}
                >
                  <Text className="text-primary text-sm font-semibold">
                    {english ? "All cities…" : "Alle Städte…"}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        }
      />
      <SettingsModal
        visible={settingsVisible}
        onClose={() => setSettingsVisible(false)}
      />
    </>
  );
}
