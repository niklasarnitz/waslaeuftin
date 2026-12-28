import { Pressable, Text, View } from "react-native";

import type {
  ListingCinema as Cinema,
  ListingShowing as Showing,
} from "@waslaeuftin/core";
import { ShowingTimePill } from "@waslaeuftin/expo/components/showing-time-pill";
import { groupShowingDays } from "@waslaeuftin/expo/utils/schedule-date";
import { useEnglish } from "@waslaeuftin/expo/utils/settings";

interface CinemaShowingsCardProps {
  cinema: Cinema;
  showings: Showing[];
  hideCinemaHeader?: boolean;
  onCinemaPress?: () => void;
  movieName?: string;
}

export function CinemaShowingsCard({
  cinema,
  showings,
  hideCinemaHeader = false,
  onCinemaPress,
  movieName,
}: CinemaShowingsCardProps) {
  const english = useEnglish();
  const locale = english ? "en-GB" : "de-DE";
  const distance =
    cinema.distanceKm == null
      ? null
      : cinema.distanceKm < 1
        ? `${Math.round(cinema.distanceKm * 1000).toLocaleString(locale)} m`
        : `${cinema.distanceKm.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
  return (
    <View
      className="border-border/40 border-t pt-3"
      style={{ borderCurve: "continuous" }}
    >
      {!hideCinemaHeader && (
        <Pressable
          onPress={onCinemaPress}
          disabled={!onCinemaPress}
          accessibilityRole={onCinemaPress ? "button" : undefined}
          style={{ minHeight: 44 }}
          className="mb-2 flex-row items-center justify-between"
        >
          <View className="mr-2 flex-1">
            <Text className="text-foreground text-base font-semibold">
              {cinema.name}
            </Text>
            {cinema.city && (
              <Text className="text-muted-foreground mt-0.5 text-xs">
                {cinema.city.name}
              </Text>
            )}
          </View>
          {distance && (
            <Text className="text-primary text-xs font-semibold">
              {distance}
            </Text>
          )}
        </Pressable>
      )}

      {groupShowingDays(showings, english).map(([day, group]) => (
        <View key={day} className="mb-2 gap-1">
          <Text className="text-muted-foreground text-xs font-semibold">
            {group.label}
          </Text>
          <View className="flex-row flex-wrap gap-1.5">
            {group.showings.map((showing) => (
              <ShowingTimePill
                key={showing.id}
                showing={showing}
                movieName={movieName}
                cinemaName={cinema.name}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
