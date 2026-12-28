import type { ErrorBoundaryProps } from "expo-router";
import { useEffect } from "react";
import { Pressable, Text, useColorScheme, View } from "react-native";
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider,
} from "expo-router/react-navigation";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { StatusBar } from "expo-status-bar";
import { captureException } from "@sentry/react-native";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";

import { trackMobileEvent } from "@waslaeuftin/expo/utils/analytics";
import { persister, queryClient } from "@waslaeuftin/expo/utils/api";
import { useSyncReminderCinemas } from "@waslaeuftin/expo/utils/reminder-cinemas";
import {
  useEnglish,
  useSyncDeviceLocale,
} from "@waslaeuftin/expo/utils/settings";
import { usePrimaryColor } from "@waslaeuftin/expo/utils/theme";
import {
  useDeviceRegistration,
  useNotificationDeepLink,
} from "@waslaeuftin/expo/utils/use-notifications";

import "@waslaeuftin/expo/styles.css";

export function ErrorBoundary(props: ErrorBoundaryProps) {
  const english = useEnglish();
  useEffect(() => {
    captureException(props.error);
  }, [props.error]);
  return (
    <View className="bg-background flex-1 items-center justify-center gap-4 p-6">
      <Text className="text-foreground text-xl font-semibold">
        {english ? "Something went wrong" : "Etwas ist schiefgelaufen"}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={props.retry}
        className="p-4"
      >
        <Text className="text-primary">
          {english ? "Try again" : "Erneut versuchen"}
        </Text>
      </Pressable>
    </View>
  );
}

function RootLayoutInner() {
  useSyncDeviceLocale();
  const english = useEnglish();
  const colorScheme = useColorScheme();
  const primaryColor = usePrimaryColor();

  useEffect(() => {
    trackMobileEvent({ name: "app-opened" });
  }, []);

  useDeviceRegistration();
  useSyncReminderCinemas();
  useNotificationDeepLink();

  return (
    <ThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
      <NativeTabs tintColor={primaryColor} minimizeBehavior="onScrollDown">
        <NativeTabs.Trigger name="(home)">
          <NativeTabs.Trigger.Icon
            sf={{ default: "film", selected: "film.fill" }}
            md="movie"
          />
          <NativeTabs.Trigger.Label>
            {english ? "Films" : "Filme"}
          </NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(upcoming)">
          <NativeTabs.Trigger.Icon
            sf={{ default: "calendar", selected: "calendar" }}
            md="calendar_month"
          />
          <NativeTabs.Trigger.Label>
            {english ? "Up Next" : "Demnächst"}
          </NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(reminders)">
          <NativeTabs.Trigger.Icon
            sf={{ default: "bell", selected: "bell.fill" }}
            md="notifications"
          />
          <NativeTabs.Trigger.Label>
            {english ? "Reminders" : "Erinnerungen"}
          </NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        {/* iOS 26 renders this as the detached liquid-glass search button on
            the tab bar (à la Apple Music). Keep it last per platform guidance. */}
        <NativeTabs.Trigger name="(search)" role="search">
          <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
          <NativeTabs.Trigger.Label>
            {english ? "Search" : "Suchen"}
          </NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
      <StatusBar style={colorScheme === "dark" ? "light" : "dark"} />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        buster: "cinema-local-programme-v2",
        maxAge: 1000 * 60 * 60 * 24,
        dehydrateOptions: {
          shouldDehydrateMutation: () => false,
          shouldDehydrateQuery: (query) => {
            const path: unknown = query.queryKey[0];
            return (
              query.state.status === "success" &&
              Array.isArray(path) &&
              [
                "cities.getCities",
                "cities.getCityMoviesAndShowingsBySlug",
                "cinemas.getCinemaBySlug",
                "devices.getUpcomingMovies",
              ].includes(path.join("."))
            );
          },
        },
      }}
    >
      <RootLayoutInner />
    </PersistQueryClientProvider>
  );
}
