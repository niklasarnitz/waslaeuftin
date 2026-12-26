import type { ErrorBoundaryProps } from "expo-router";
import { useEffect } from "react";
import { useColorScheme } from "react-native";
import { ErrorBoundary as RouterErrorBoundary } from "expo-router";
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
import { usePrimaryColor } from "@waslaeuftin/expo/utils/theme";
import {
  useDeviceRegistration,
  useNotificationDeepLink,
} from "@waslaeuftin/expo/utils/use-notifications";

import "@waslaeuftin/expo/styles.css";

export function ErrorBoundary(props: ErrorBoundaryProps) {
  useEffect(() => {
    captureException(props.error);
  }, [props.error]);
  return <RouterErrorBoundary {...props} />;
}

function RootLayoutInner() {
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
          <NativeTabs.Trigger.Label>Filme</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(upcoming)">
          <NativeTabs.Trigger.Icon
            sf={{ default: "calendar", selected: "calendar" }}
            md="calendar_month"
          />
          <NativeTabs.Trigger.Label>Demnächst</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="(reminders)">
          <NativeTabs.Trigger.Icon
            sf={{ default: "bell", selected: "bell.fill" }}
            md="notifications"
          />
          <NativeTabs.Trigger.Label>Erinnerungen</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        {/* iOS 26 renders this as the detached liquid-glass search button on
            the tab bar (à la Apple Music). Keep it last per platform guidance. */}
        <NativeTabs.Trigger name="(search)" role="search">
          <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
          <NativeTabs.Trigger.Label>Suchen</NativeTabs.Trigger.Label>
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
