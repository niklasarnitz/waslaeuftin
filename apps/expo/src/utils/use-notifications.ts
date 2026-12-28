import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";

import { apiClient } from "@waslaeuftin/expo/utils/api";
import {
  getOrCreateDeviceId,
  useDeviceStore,
} from "@waslaeuftin/expo/utils/device";
import {
  parseReminderNotificationData,
  registerForPushNotificationsAsync,
} from "@waslaeuftin/expo/utils/notifications";
import { useEnglish } from "@waslaeuftin/expo/utils/settings";

/**
 * On startup: ensures the anonymous device id exists, obtains a push token (if
 * permitted), and registers the device with the backend.
 */
export const useDeviceRegistration = () => {
  const setDeviceId = useDeviceStore((state) => state.setDeviceId);
  const english = useEnglish();

  useEffect(() => {
    if (Platform.OS !== "android") return;
    void Notifications.setNotificationChannelAsync("default", {
      name: english ? "Reminders" : "Erinnerungen",
      importance: Notifications.AndroidImportance.DEFAULT,
    }).catch(() => undefined);
  }, [english]);

  useEffect(() => {
    const state = { cancelled: false, syncing: false, rerun: false };
    let requestPermission = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const isCancelled = () => state.cancelled;
    const sync = async () => {
      if (isCancelled()) return;
      if (state.syncing) {
        state.rerun = true;
        return;
      }
      state.syncing = true;
      clearTimeout(retryTimer);
      try {
        const deviceId = await getOrCreateDeviceId();
        if (isCancelled()) return;
        setDeviceId(deviceId);
        const expoPushToken =
          await registerForPushNotificationsAsync(requestPermission);
        requestPermission = false;
        if (isCancelled()) return;
        await apiClient.devices.registerDevice.mutate({
          deviceId,
          expoPushToken,
        });
      } catch {
        // Do not log tRPC errors: they may contain device IDs or push tokens.
        if (!isCancelled()) retryTimer = setTimeout(() => void sync(), 30_000);
      } finally {
        state.syncing = false;
        if (state.rerun) {
          state.rerun = false;
          void sync();
        }
      }
    };
    void sync();
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") void sync();
    });
    const tokenListener = Notifications.addPushTokenListener(() => void sync());

    return () => {
      state.cancelled = true;
      clearTimeout(retryTimer);
      appState.remove();
      tokenListener.remove();
    };
  }, [setDeviceId]);
};

/**
 * Routes to the movie detail screen when a reminder notification is tapped,
 * handling both the foreground/background case and a cold start from a tap.
 */
export const useNotificationDeepLink = () => {
  const router = useRouter();
  const lastResponse = Notifications.useLastNotificationResponse();
  const handledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!lastResponse) return;

    const identifier = lastResponse.notification.request.identifier;
    if (handledRef.current === identifier) return;

    const reminder = parseReminderNotificationData(
      lastResponse.notification.request.content.data,
    );
    if (!reminder) return;

    handledRef.current = identifier;
    router.push({
      pathname: "/movie/[movieName]",
      params: {
        movieName: reminder.movieName,
        tmdbMovieId: String(reminder.tmdbMovieId),
        cinemaId: reminder.cinemaId ? String(reminder.cinemaId) : undefined,
        cinemaSlug: reminder.cinemaSlug,
        date: reminder.date,
      },
    });
  }, [lastResponse, router]);
};
