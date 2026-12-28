"use client";

import { useCallback } from "react";
import { useQueryState } from "nuqs";

import {
  countryCalendarDate,
  parseProgrammeCalendarDate,
} from "@waslaeuftin/components/schedule-calendar";
import { DatePicker } from "@waslaeuftin/components/ui/date-picker";
import { serializeCalendarDate } from "@waslaeuftin/helpers/calendarDate";
import { useEnglish } from "@waslaeuftin/lib/language";

export const UrlDatePicker = ({
  compact = false,
  country = "GERMANY",
}: {
  compact?: boolean;
  country?: string;
}) => {
  const scheduleCalendarDate = (offset = 0) =>
    countryCalendarDate(offset, country);
  const english = useEnglish();
  const [date, setDate] = useQueryState("date", {
    parse: parseProgrammeCalendarDate,
    serialize: serializeCalendarDate,
    shallow: false,
  });

  const updateDate = useCallback(
    async (date: Date | undefined) => {
      if (
        !date ||
        serializeCalendarDate(date) ===
          serializeCalendarDate(countryCalendarDate(0, country))
      ) {
        await setDate(null);
      } else {
        await setDate(date ?? null);
      }
    },
    [setDate, country],
  );

  const quickDateButtons = [
    {
      label: english ? "Today" : "Heute",
      value: scheduleCalendarDate(),
      isActive:
        !date ||
        serializeCalendarDate(date) ===
          serializeCalendarDate(scheduleCalendarDate()),
    },
    {
      label: english ? "Tomorrow" : "Morgen",
      value: scheduleCalendarDate(1),
      isActive:
        Boolean(date) &&
        serializeCalendarDate(date!) ===
          serializeCalendarDate(scheduleCalendarDate(1)),
    },
  ];

  if (compact) {
    return (
      <DatePicker
        compact
        country={country}
        value={date ?? scheduleCalendarDate()}
        onChange={updateDate}
      />
    );
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:justify-end">
      <div className="border-border/80 bg-muted/50 inline-flex w-full gap-1 rounded-lg border p-1 sm:w-auto">
        {quickDateButtons.map((button) => (
          <button
            key={button.label}
            type="button"
            onClick={() => {
              void updateDate(button.value);
            }}
            aria-pressed={button.isActive}
            className={`focus-visible:ring-ring h-8 flex-1 rounded-md px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none sm:flex-none ${
              button.isActive
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-background"
            }`}
          >
            {button.label}
          </button>
        ))}
      </div>
      <DatePicker
        country={country}
        value={date ?? scheduleCalendarDate()}
        onChange={updateDate}
      />
    </div>
  );
};
