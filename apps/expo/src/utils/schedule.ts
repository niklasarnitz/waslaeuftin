import { useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import { createScheduleDate } from "@waslaeuftin/core";
import { getScheduleTimeZone } from "@waslaeuftin/core/date";
import { parseProgrammeDate } from "@waslaeuftin/expo/utils/schedule-date";

export {
  parseProgrammeDate,
  parseScheduleDate,
  scheduleDateKey,
} from "@waslaeuftin/expo/utils/schedule-date";

export function useScheduleToday(country = "GERMANY") {
  const timeZone = getScheduleTimeZone(country);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = () => {
      const next = new Date();
      setNow((previous) =>
        createScheduleDate(0, previous, timeZone).getTime() ===
        createScheduleDate(0, next, timeZone).getTime()
          ? previous
          : next,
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
  }, [timeZone]);
  return useMemo(() => createScheduleDate(0, now, timeZone), [now, timeZone]);
}

// An explicit selection stays fixed; the default follows the cinema-local day.
export function useScheduleSelection(initial?: string, country = "GERMANY") {
  const today = useScheduleToday(country);
  const [explicitDate, setDate] = useState(() => parseProgrammeDate(initial));
  const selectDate = (date: Date | undefined) =>
    setDate(date?.getTime() === today.getTime() ? undefined : date);
  return [explicitDate ?? today, selectDate] as const;
}
