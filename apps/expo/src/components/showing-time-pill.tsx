import { Alert, Pressable, Share, Text, View } from "react-native";
import * as Haptics from "expo-haptics";

import type { ListingShowing as Showing } from "@waslaeuftin/core";
import {
  categorizeShowingTags,
  formatTime,
  SCHEDULE_TIME_ZONE,
} from "@waslaeuftin/core";
import { AppIcon } from "@waslaeuftin/expo/components/app-icon";
import { openExternalUrl } from "@waslaeuftin/expo/utils/open-url";
import { useEnglish } from "@waslaeuftin/expo/utils/settings";
import { usePrimaryColor } from "@waslaeuftin/expo/utils/theme";

interface ShowingTimePillProps {
  showing: Showing;
  titleTags?: string[];
  movieName?: string;
  cinemaName?: string;
}

async function openBooking(url: string | null) {
  await openExternalUrl(url);
}

export function ShowingTimePill({
  showing,
  titleTags,
  movieName,
  cinemaName,
}: ShowingTimePillProps) {
  const primaryColor = usePrimaryColor();
  const english = useEnglish();
  const listing = showing.bookingUrl?.startsWith(
    "https://www.picturehouses.com/cinema/",
  );
  const unavailable = english
    ? "Online booking unavailable"
    : "Onlinebuchung nicht verfügbar";
  const information = english
    ? "Showing information"
    : "Vorstellungsinformationen";
  // In the cinema's time zone, not the device's.
  const timeStr = formatTime(showing.dateTime, showing.timeZone);
  const dateStr = new Date(showing.dateTime).toLocaleDateString(
    english ? "en-GB" : "de-DE",
    {
      dateStyle: "full",
      timeZone: showing.timeZone ?? SCHEDULE_TIME_ZONE,
    },
  );
  const { prominentTags, infoItems } = categorizeShowingTags(
    [...(titleTags ?? []), ...(showing.tags ?? [])],
    showing.showingAdditionalData,
    english,
  );

  const handleLongPress = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const movieTitle = movieName ? `„${movieName}“` : "dieser Film";
    const cinemaLoc = cinemaName ? ` im ${cinemaName}` : "";
    const dateInfo = dateStr ? ` am ${dateStr}` : "";
    const shareText = english
      ? `Fancy a film? 🎬\n${movieName ?? "This film"} on ${dateStr} at ${timeStr}${cinemaName ? ` at ${cinemaName}` : ""}!${showing.bookingUrl ? `\n\n${listing ? "Cinema listings" : "Book tickets"}: ${showing.bookingUrl}` : ""}`
      : `Lust auf Kino? 🎬\n${movieTitle}${dateInfo} um ${timeStr} Uhr${cinemaLoc}!${
          showing.bookingUrl
            ? `\n\n${listing ? "Kinoprogramm" : "Tickets buchen"}: ${showing.bookingUrl}`
            : ""
        }`;

    try {
      await Share.share({
        message: shareText,
        title: english
          ? `Share ${movieName ?? "showing"}`
          : `${movieName ?? "Kino-Vorstellung"} teilen`,
      });
    } catch (err) {
      console.error("Failed to share showing:", err);
    }
  };

  return (
    <View className="flex-row items-center">
      <Pressable
        onPress={() =>
          showing.bookingUrl
            ? openBooking(showing.bookingUrl)
            : Alert.alert(
                unavailable,
                `${movieName ?? "Film"} · ${cinemaName ?? (english ? "Cinema" : "Kino")}\n${dateStr}, ${timeStr}${english ? "" : " Uhr"}`,
              )
        }
        onLongPress={handleLongPress}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityLabel={`${movieName ?? "Film"}, ${cinemaName ?? (english ? "Cinema" : "Kino")}, ${dateStr}, ${timeStr}${english ? "" : " Uhr"}${prominentTags.length ? `, ${prominentTags.join(", ")}` : ""}${showing.bookingUrl ? "" : `, ${unavailable}`}`}
        accessibilityHint={
          showing.bookingUrl
            ? english
              ? listing
                ? "Tap to open cinema listings. Hold to share this showing."
                : "Tap to open tickets. Hold to share this showing."
              : listing
                ? "Tippen, um das Kinoprogramm zu öffnen. Gedrückt halten, um die Vorstellung zu teilen."
                : "Tippen, um Tickets zu öffnen. Gedrückt halten, um die Vorstellung zu teilen."
            : english
              ? "No online booking. Hold to share this showing."
              : "Keine Onlinebuchung. Gedrückt halten, um die Vorstellung zu teilen."
        }
        style={{ minHeight: 44, flexShrink: 1, alignContent: "center" }}
        className="relative flex-row flex-wrap items-center justify-center gap-1.5 px-3 py-2 active:opacity-75"
      >
        <View
          pointerEvents="none"
          className="bg-primary/10"
          style={{
            position: "absolute",
            top: 6,
            bottom: 6,
            left: 0,
            right: 0,
            borderRadius: 10,
          }}
        />
        {/* Time — text-sm */}
        <Text className="text-primary text-sm font-bold">{timeStr}</Text>
        {listing && (
          <Text className="text-primary text-xs">
            {english ? "Cinema listings" : "Kinoprogramm"}
          </Text>
        )}
        {!showing.bookingUrl && (
          <Text className="text-muted-foreground text-xs">
            {english ? "No online booking" : "Keine Onlinebuchung"}
          </Text>
        )}
        {prominentTags.map((tag) => {
          let badgeStyle = "bg-primary/20 text-primary";
          if (["OV", "OmU", "OmeU", "OmEU"].includes(tag)) {
            badgeStyle =
              "bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400";
          } else if (["3D"].includes(tag)) {
            badgeStyle =
              "bg-cyan-100 text-cyan-600 dark:bg-cyan-950/60 dark:text-cyan-400";
          } else if (["70mm", "35mm", "IMAX", "IMAX 3D"].includes(tag)) {
            badgeStyle =
              "bg-purple-100 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400";
          }

          return (
            <Text
              key={`expo-tag-${showing.id}-${tag}`}
              className={`rounded-md px-1.5 py-0.5 text-xs font-black uppercase ${badgeStyle}`}
            >
              {tag}
            </Text>
          );
        })}
      </Pressable>
      {infoItems.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={information}
          onPress={() => {
            Alert.alert(
              information,
              infoItems.map((item) => `• ${item}`).join("\n"),
              [{ text: "OK" }],
            );
          }}
          style={{ minHeight: 44, minWidth: 44 }}
          className="items-center justify-center active:opacity-70"
        >
          <AppIcon name="info.circle" size={16} color={primaryColor} />
        </Pressable>
      )}
    </View>
  );
}
