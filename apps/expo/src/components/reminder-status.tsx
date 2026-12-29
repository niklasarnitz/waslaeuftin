import { Pressable, Text, View } from "react-native";

interface ReminderStatusProps {
  english?: boolean;
  names: string[];
  isLoading: boolean;
  isError: boolean;
  isPending: boolean;
  mutationError: boolean;
  onRetry: () => void;
}

export function ReminderStatus({
  english = false,
  names,
  isLoading,
  isError,
  isPending,
  mutationError,
  onRetry,
}: ReminderStatusProps) {
  const noCinemas = !isLoading && !isError && !names.length;
  if (!noCinemas && !isPending && !mutationError && !isError) return null;
  return (
    <View className="mb-4 gap-2">
      {noCinemas && (
        <Text className="text-muted-foreground text-xs">
          {english
            ? "To receive reminders, save a favourite cinema or enable location on the home screen."
            : "Keine Kinos ausgewählt. Speichere Lieblingskinos oder aktiviere den Standort auf der Startseite, damit Erinnerungen zugestellt werden können."}
        </Text>
      )}
      {isPending && (
        <Text accessibilityLiveRegion="polite" className="text-primary text-sm">
          {english ? "Saving reminder…" : "Erinnerung wird gespeichert…"}
        </Text>
      )}
      {mutationError && (
        <Text
          accessibilityLiveRegion="polite"
          className="text-foreground text-sm"
        >
          {english
            ? "Could not save your changes. Try again."
            : "Änderung fehlgeschlagen. Bitte versuche die Aktion erneut."}
        </Text>
      )}
      {isError && (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          className="py-3"
        >
          <Text className="text-primary">
            {english
              ? "Could not load reminders or cinemas. Try again."
              : "Erinnerungen oder Kinoauswahl konnten nicht geladen werden. Erneut versuchen."}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
