import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";

import { getEnglish } from "@waslaeuftin/expo/utils/settings";

export { parseReminderNotificationData } from "@waslaeuftin/expo/utils/reminder-notification";

// Show banners while the app is foregrounded.
Notifications.setNotificationHandler({
  handleNotification: () =>
    Promise.resolve({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
});

const getProjectId = (): string | undefined => {
  const extra = Constants.expoConfig?.extra as
    { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
};

/**
 * Requests notification permission and returns the device's Expo push token.
 * Returns `null` only when permission is denied, so registration can clear the
 * old token. Configuration and transport failures are retried, not revocations.
 */
export const registerForPushNotificationsAsync = async (
  requestPermission = true,
): Promise<string | null> => {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: getEnglish() ? "Reminders" : "Erinnerungen",
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }

  const granted = Notifications.PermissionStatus.GRANTED;
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let status = existingStatus;
  if (existingStatus !== granted && requestPermission) {
    const request = await Notifications.requestPermissionsAsync();
    status = request.status;
  }
  if (status !== granted) {
    return null;
  }

  const projectId = getProjectId();
  if (!projectId) {
    throw new Error("Missing EAS projectId");
  }

  // A transport error must not be confused with revoked permission.
  const token = await Notifications.getExpoPushTokenAsync({ projectId });
  return token.data;
};
