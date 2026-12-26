import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { createScheduleDate } from "@waslaeuftin/core";
import { parseScheduleDate } from "@waslaeuftin/expo/utils/schedule-date";

export {
  parseScheduleDate,
  scheduleDateKey,
} from "@waslaeuftin/expo/utils/schedule-date";

export function useScheduleToday() {
  const [today, setToday] = useState(() => createScheduleDate());
  useEffect(() => {
    const update = () => {
      const next = createScheduleDate();
      setToday((previous) =>
        previous.getTime() === next.getTime() ? previous : next,
      );
    };
    const timer = setInterval(update, 15_000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") update();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return today;
}

// An explicit selection stays fixed; the default "today" follows Berlin midnight.
export function useScheduleSelection(initial?: string) {
  const today = useScheduleToday();
  const [explicitDate, setDate] = useState(() => parseScheduleDate(initial));
  return [explicitDate ?? today, setDate] as const;
}
