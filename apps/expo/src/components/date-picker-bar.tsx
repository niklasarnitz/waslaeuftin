import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";

import { createScheduleDate, isSameScheduleDay } from "@waslaeuftin/core";
import { getScheduleTimeZone } from "@waslaeuftin/core/date";
import { useScheduleToday } from "@waslaeuftin/expo/utils/schedule";
import { useEnglish } from "@waslaeuftin/expo/utils/settings";

interface DatePickerBarProps {
  selectedDate: Date;
  onChange: (date: Date) => void;
  country?: string;
}

export function DatePickerBar({
  selectedDate,
  onChange,
  country = "GERMANY",
}: DatePickerBarProps) {
  const timeZone = getScheduleTimeZone(country);
  const english = useEnglish();
  const locale = english ? "en-GB" : "de-DE";
  const dayNumberFormatter = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    timeZone,
  });
  const weekdayFormatter = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone,
  });
  const today = useScheduleToday(country);
  // Generate next 10 days
  const days = Array.from({ length: 10 }, (_, index) =>
    createScheduleDate(index, today, timeZone),
  );

  const handlePress = (date: Date) => {
    if (Platform.OS === "ios") void Haptics.selectionAsync();
    onChange(date);
  };

  return (
    <View className="pt-1">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, gap: 4 }}
      >
        {days.map((date, index) => {
          const active = isSameScheduleDay(date, selectedDate, timeZone);

          let dayName = weekdayFormatter.format(date);
          if (index === 0) dayName = english ? "Today" : "Heute";
          if (index === 1) dayName = english ? "Tomorrow" : "Morgen";

          return (
            <Pressable
              key={index}
              onPress={() => handlePress(date)}
              accessibilityRole="button"
              accessibilityLabel={date.toLocaleDateString(locale, {
                dateStyle: "full",
                timeZone,
              })}
              accessibilityState={{ selected: active }}
              className="justify-center active:opacity-70"
              style={{ minHeight: 44 }}
            >
              <View
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  minHeight: 32,
                }}
                className={`rounded-full ${active ? "bg-action" : ""}`}
              >
                <Text
                  className={`text-sm font-semibold tabular-nums ${
                    active ? "text-white" : "text-muted-foreground"
                  }`}
                >
                  {dayName} {dayNumberFormatter.format(date)}
                  {english ? "" : "."}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
