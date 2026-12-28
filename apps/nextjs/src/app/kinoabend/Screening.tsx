"use client";

import { CalendarPlus, Ticket } from "lucide-react";

import type { RouterOutputs } from "@waslaeuftin/api";
import { SCHEDULE_TIME_ZONE } from "@waslaeuftin/core/date";
import { useEnglish } from "@waslaeuftin/lib/language";

import { pollDetails, pollStatus } from "./language";

export type Slot = RouterOutputs["polls"]["preview"][number];
export const dateLabel = (english = false, timeZone = SCHEDULE_TIME_ZONE) =>
  new Intl.DateTimeFormat(english ? "en-GB" : "de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
export const primary =
  "rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50 hover:brightness-95";
export const secondary =
  "rounded-xl border px-3 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50";
export const field =
  "w-full rounded-xl bg-background border px-3 py-2.5 text-base font-normal";

function calendar(s: Slot, english: boolean) {
  const stamp = (d: Date) =>
    d
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d+Z$/, "Z");
  const escape = (value: string) =>
    value.replace(/[\\;,]/g, "\\$&").replace(/[\r\n]+/g, "\\n");
  const text = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//waslaeuft.in//Kinoabend//DE",
    "BEGIN:VEVENT",
    `UID:showing-${s.id}@waslaeuft.in`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(s.dateTime)}`,
    ...(s.runtime && s.runtime > 0
      ? [
          `DURATION:PT${s.runtime}M`,
          english
            ? "DESCRIPTION:Estimated end time excludes adverts and intervals."
            : "DESCRIPTION:Endzeit geschätzt ohne Werbung und Pausen.",
        ]
      : []),
    `SUMMARY:${escape(s.movie)}`,
    `LOCATION:${escape(s.venue)}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(text)}`;
}

export function Screening({ s }: { s: Slot }) {
  const english = useEnglish();
  return (
    <div className="min-w-0 space-y-1 wrap-anywhere">
      <p className="text-primary text-sm font-bold tabular-nums">
        {dateLabel(english, s.timeZone).format(s.dateTime)}
        {!english && " Uhr"}
      </p>
      <h3 className="text-lg leading-tight font-bold">{s.movie}</h3>
      <p className="text-sm">{s.venue}</p>
      {s.details && (
        <p className="text-muted-foreground text-xs">
          {pollDetails(s.details, english)}
        </p>
      )}
      {s.status ? (
        <p className="text-destructive text-sm font-medium">
          {pollStatus(s.status, english)}
        </p>
      ) : (
        <div className="text-primary flex gap-4 pt-1 text-xs font-semibold">
          {s.bookingUrl && (
            <a
              className="inline-flex min-h-8 items-center gap-1 hover:underline"
              href={s.bookingUrl}
              target="_blank"
              rel="noreferrer"
            >
              <Ticket className="size-4" />
              Tickets
            </a>
          )}
          <a
            className="inline-flex min-h-8 items-center gap-1 hover:underline"
            download="kinoabend.ics"
            href={calendar(s, english)}
          >
            <CalendarPlus className="size-4" />
            {english ? "Calendar" : "Kalender"}
          </a>
        </div>
      )}
    </div>
  );
}
