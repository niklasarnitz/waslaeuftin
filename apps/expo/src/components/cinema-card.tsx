import { Pressable, Text, View } from "react-native";

import { MoviePoster } from "@waslaeuftin/expo/components/movie-poster";
import { ShowingTimePill } from "@waslaeuftin/expo/components/showing-time-pill";
import { useEnglish } from "@waslaeuftin/expo/utils/settings";

interface Showing {
  id: number;
  dateTime: Date | string;
  bookingUrl: string | null;
  showingAdditionalData: string[];
  timeZone?: string;
}

interface Movie {
  name: string;
  coverUrl: string | null;
  showings: Showing[];
}

interface Cinema {
  id: number;
  name: string;
  slug: string;
  distanceKm?: number;
  city?: { name: string; slug: string };
  movies: Movie[];
}

interface CinemaCardProps {
  cinema: Cinema;
  onCinemaPress?: () => void;
  hideHeader?: boolean;
}

export function CinemaCard({
  cinema,
  onCinemaPress,
  hideHeader = false,
}: CinemaCardProps) {
  const english = useEnglish();
  return (
    <View
      className="bg-card mb-4 rounded-3xl p-4"
      style={{ borderCurve: "continuous" }}
    >
      {/* Header */}
      {!hideHeader && (
        <Pressable onPress={onCinemaPress} className="mb-3">
          <Text className="text-foreground text-xl font-bold tracking-tight">
            {cinema.name}
          </Text>
          <View className="mt-0.5 flex-row items-center gap-1.5">
            {cinema.city && (
              <Text className="text-muted-foreground text-sm font-medium">
                {cinema.city.name}
              </Text>
            )}
            {cinema.distanceKm !== undefined && (
              <>
                {cinema.city && (
                  <Text className="text-muted-foreground/60 text-xs">•</Text>
                )}
                <Text className="text-primary text-sm font-semibold">
                  {cinema.distanceKm.toLocaleString(
                    english ? "en-GB" : "de-DE",
                    { maximumFractionDigits: 1 },
                  )}{" "}
                  {english ? "km away" : "km entfernt"}
                </Text>
              </>
            )}
          </View>
        </Pressable>
      )}

      {/* Movies & Screenings */}
      {cinema.movies.length > 0 ? (
        <View className="mt-2 gap-4">
          {cinema.movies.map((movie, index) => (
            <View
              key={`${movie.name}-${index}`}
              className="border-border/30 border-t pt-3"
            >
              <View className="flex-row gap-3">
                <MoviePoster coverUrl={movie.coverUrl} size="sm" />
                <View className="flex-1">
                  <Text
                    className="text-foreground text-base font-semibold"
                    numberOfLines={2}
                  >
                    {movie.name}
                  </Text>

                  {/* Showtimes List */}
                  <View className="mt-2 flex-row flex-wrap gap-2">
                    {movie.showings.map((showing) => (
                      <ShowingTimePill key={showing.id} showing={showing} />
                    ))}
                  </View>
                </View>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View className="border-border/30 border-t pt-3">
          <Text className="text-muted-foreground text-sm italic">
            {english
              ? "No showings found for this date."
              : "Keine Vorstellungen für dieses Datum gefunden."}
          </Text>
        </View>
      )}
    </View>
  );
}
