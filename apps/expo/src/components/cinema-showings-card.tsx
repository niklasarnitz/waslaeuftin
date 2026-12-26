import { Pressable, Text, View } from "react-native";

import type {
  ListingCinema as Cinema,
  ListingShowing as Showing,
} from "@waslaeuftin/core";
import { formatDistance } from "@waslaeuftin/core";
import { ShowingTimePill } from "@waslaeuftin/expo/components/showing-time-pill";
import { groupShowingDays } from "@waslaeuftin/expo/utils/schedule-date";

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
          {formatDistance(cinema.distanceKm) && (
            <Text className="text-primary text-xs font-semibold">
              {formatDistance(cinema.distanceKm)}
            </Text>
          )}
        </Pressable>
      )}

      {groupShowingDays(showings).map(([day, group]) => (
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
