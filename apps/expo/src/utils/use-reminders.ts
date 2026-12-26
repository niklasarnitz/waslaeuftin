import { Alert } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { trackMobileEvent } from "@waslaeuftin/expo/utils/analytics";
import { trpc } from "@waslaeuftin/expo/utils/api";
import { useDeviceStore } from "@waslaeuftin/expo/utils/device";
import { useReminderCinemas } from "@waslaeuftin/expo/utils/reminder-cinemas";

export interface RememberableMovie {
  tmdbMovieId: number;
  title: string;
  posterPath: string | null;
}

/**
 * Device-scoped "Erinnerungen" (reminders) for upcoming movies. Exposes the
 * current list, a quick membership lookup, and a toggle that adds/removes a
 * reminder and refreshes the list.
 */
export const useReminders = () => {
  const deviceId = useDeviceStore((state) => state.deviceId);
  const queryClient = useQueryClient();
  const profile = useReminderCinemas();

  const remindersQuery = useQuery(
    trpc.devices.getReminders.queryOptions(
      { deviceId: deviceId ?? "" },
      { enabled: !!deviceId },
    ),
  );

  const reminders = remindersQuery.data ?? [];
  const reminderIds = new Set(
    reminders.map((reminder) => reminder.tmdbMovieId),
  );

  const invalidate = () =>
    queryClient.invalidateQueries(
      trpc.devices.getReminders.queryFilter({ deviceId: deviceId ?? "" }),
    );

  const addReminder = useMutation(
    trpc.devices.addReminder.mutationOptions({
      onSuccess: invalidate,
    }),
  );
  const removeReminder = useMutation(
    trpc.devices.removeReminder.mutationOptions({ onSuccess: invalidate }),
  );

  const toggle = (movie: RememberableMovie) => {
    if (addReminder.isPending || removeReminder.isPending) return;
    if (!deviceId || remindersQuery.isPending || remindersQuery.isError) {
      Alert.alert(
        "Erinnerungen nicht bereit",
        "Bitte lade die Erinnerungen erneut und versuche es noch einmal.",
      );
      return;
    }
    if (reminderIds.has(movie.tmdbMovieId)) {
      trackMobileEvent({
        name: "mobile-reminder-toggled",
        screen: "reminders",
        action: "remove",
        targetType: "movie",
      });
      removeReminder.mutate({ deviceId, tmdbMovieId: movie.tmdbMovieId });
    } else {
      if (profile.syncError || profile.syncPending) {
        Alert.alert(
          "Kinoauswahl noch nicht bereit",
          profile.syncError
            ? "Die Kinoauswahl konnte nicht gespeichert werden. Bitte gleiche sie erneut ab, bevor du eine Erinnerung anlegst."
            : "Die Kinoauswahl wird gerade gespeichert. Bitte versuche es gleich noch einmal.",
          [
            { text: "OK" },
            ...(profile.syncError
              ? [{ text: "Erneut abgleichen", onPress: profile.retry }]
              : []),
          ],
        );
        return;
      }
      if (profile.isLoading || profile.isError || profile.names.length === 0) {
        Alert.alert(
          "Noch keine Kinoauswahl",
          profile.isError
            ? "Die Kinoauswahl konnte nicht geladen werden. Bitte erneut versuchen."
            : "Wähle zuerst Lieblingskinos über das Stern-Symbol oder erlaube den Standortzugriff auf der Startseite. Ohne Kinoauswahl kann keine Erinnerung zugestellt werden.",
        );
        return;
      }
      Alert.alert("Diese Kinos beobachten", profile.names.join("\n"), [
        { text: "Abbrechen", style: "cancel" },
        {
          text: "Erinnerung aktivieren",
          onPress: () => {
            trackMobileEvent({
              name: "mobile-reminder-toggled",
              screen: "upcoming",
              action: "add",
              targetType: "movie",
            });
            addReminder.mutate({
              deviceId,
              tmdbMovieId: movie.tmdbMovieId,
              title: movie.title,
              posterPath: movie.posterPath ?? undefined,
            });
          },
        },
      ]);
    }
  };

  return {
    deviceId,
    reminders,
    reminderIds,
    isLoading: !deviceId || remindersQuery.isLoading,
    isError: remindersQuery.isError,
    retry: remindersQuery.refetch,
    isPending: addReminder.isPending || removeReminder.isPending,
    mutationError: addReminder.isError || removeReminder.isError,
    profile,
    isReminded: (tmdbMovieId: number) => reminderIds.has(tmdbMovieId),
    toggle,
  };
};
