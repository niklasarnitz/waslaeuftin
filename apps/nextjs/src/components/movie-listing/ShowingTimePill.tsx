"use client";

import { useId } from "react";
import { Check, ChevronDown, Clock3, X } from "lucide-react";

import type { ListingShowing } from "@waslaeuftin/core";
import type { ProgrammePreferences } from "@waslaeuftin/helpers/programmePreferences";
import { ShortlistButton } from "@waslaeuftin/components/movie-listing/ShortlistButton";
import { TicketLink } from "@waslaeuftin/components/movie-listing/TicketLink";
import {
  categorizeShowingTags,
  filterTagLabel,
  formatShowingTime,
  formatTime,
  screeningTickets,
  TAG_OPTIONS,
} from "@waslaeuftin/core";
import { scheduleDateKey } from "@waslaeuftin/core/date";
import {
  matchedLanguage,
  matchesFormat,
} from "@waslaeuftin/helpers/programmePreferences";
import { screeningLabels } from "@waslaeuftin/helpers/screeningLabels";
import { useEnglish } from "@waslaeuftin/lib/language";

type ShowingTimePillProps = {
  compact?: boolean;
  showing: ListingShowing;
  movieName: string;
  cinemaName: string;
  preferences?: ProgrammePreferences;
  /** Film length in minutes; without it no finish time is shown. */
  runtime?: number | null;
};

/** Explains the finish times; show once next to any group of pills with them. */
export const FinishTimeNote = () => {
  const english = useEnglish();
  return (
    <p className="text-muted-foreground text-xs">
      {english
        ? "Estimated finish times: start plus film runtime, excluding adverts and breaks."
        : "Endzeiten geschätzt: Beginn plus Filmlaufzeit, ohne Werbung und Pausen."}
    </p>
  );
};

export const ShowingTimePill = ({
  compact = false,
  showing,
  movieName,
  cinemaName,
  preferences,
  runtime,
}: ShowingTimePillProps) => {
  const english = useEnglish();
  const infoId = useId();
  const formattedTime = formatTime(showing.dateTime, showing.timeZone);
  const showingTime = formatShowingTime(
    showing.dateTime,
    showing.timeZone,
    english,
  );
  const formattedDate = new Intl.DateTimeFormat(english ? "en-GB" : "de-DE", {
    dateStyle: "full",
    timeZone: showing.timeZone ?? "Europe/Berlin",
  }).format(new Date(showing.dateTime));
  // Adding to the instant, not the wall clock, keeps DST changes correct.
  const finish =
    runtime && runtime > 0
      ? new Date(new Date(showing.dateTime).getTime() + runtime * 60_000)
      : null;
  const finishTime = finish && formatTime(finish, showing.timeZone);
  const finishesNextDay =
    finish !== null &&
    scheduleDateKey(finish, showing.timeZone) !==
      scheduleDateKey(showing.dateTime, showing.timeZone);
  const { prominentTags, infoItems, auditorium, accessibility } =
    categorizeShowingTags(showing.tags ?? [], showing.showingAdditionalData);
  const languageMatch = matchedLanguage(showing, preferences);
  const { availability, price, notes } = screeningTickets(
    infoItems.filter(
      (item) => item !== auditorium && !accessibility.includes(item),
    ),
  );
  const status = availability[0];
  const label = (value: string) => {
    if (!english) return value;
    // Keep canonical IDs and source notes intact; translate display labels only.
    const option = TAG_OPTIONS.find((option) => option.id === value);
    if (option && !["OV", "OmU"].includes(value))
      return filterTagLabel(option, english);
    return screeningLabels[value as keyof typeof screeningLabels] ?? value;
  };
  const context = [
    movieName,
    cinemaName,
    formattedDate,
    english ? formattedTime : `${formattedTime} Uhr`,
    ...(finishTime
      ? [
          english
            ? `Estimated finish ${finishTime}${finishesNextDay ? " the next day" : ""} (excluding adverts and breaks)`
            : `Ende ca. ${finishTime} Uhr${finishesNextDay ? " am Folgetag" : ""} (geschätzt, ohne Werbung und Pausen)`,
        ]
      : []),
    ...prominentTags.map(label),
    ...availability.map(label),
    ...(price ? [label(price)] : []),
    ...(auditorium ? [auditorium] : []),
    ...accessibility.map(label),
    ...notes,
  ].join(", ");
  const bookingUrl = showing.bookingUrl?.trim();
  const listing = bookingUrl?.startsWith(
    "https://www.picturehouses.com/cinema/",
  );
  const ariaLabelText = bookingUrl
    ? listing
      ? english
        ? `View cinema listings for ${context}`
        : `Kinoprogramm für ${context} ansehen`
      : english
        ? `Check tickets for ${context} with the cinema`
        : `Tickets für ${context} beim Kino prüfen`
    : `${context}. ${english ? "Online booking unavailable" : "Onlinebuchung nicht verfügbar. Kein Buchungslink"}`;
  // The narrow weekly grid stacks the finish time below the start.
  const timeLayout = compact
    ? "flex-col items-start justify-center"
    : "items-center gap-1.5";
  const time = (
    <>
      {!compact && (
        <Clock3 className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
      )}
      <span>{compact ? formattedTime : showingTime}</span>
      {listing && (
        <span className="text-xs font-normal">
          {english ? "Cinema listings" : "Kinoprogramm"}
        </span>
      )}
      {finishTime && (
        <span
          className={`text-muted-foreground font-normal ${compact ? "text-[10px] leading-tight" : "text-[11px]"}`}
        >
          <span className="whitespace-nowrap">
            {english ? "until approx." : "bis ca."} {finishTime}
          </span>
          {finishesNextDay && (
            <>
              {" "}
              <span className="whitespace-nowrap">
                {english ? "(+1 day)" : "(+1 Tag)"}
              </span>
            </>
          )}
        </span>
      )}
    </>
  );

  const trigger = {
    "aria-label": `${english ? "Showing information" : "Vorstellungsinformationen"}: ${context}`,
    className:
      "text-muted-foreground hover:bg-muted focus-visible:ring-ring flex max-w-full min-h-7 cursor-pointer list-none items-center gap-1 rounded-md px-1 text-[11px] font-medium wrap-anywhere focus-visible:ring-2 [&::-webkit-details-marker]:hidden",
    children: (
      <>
        {auditorium ?? (english ? "Info" : "Infos")}
        <ChevronDown
          aria-hidden="true"
          className="size-3 shrink-0 group-open/info:rotate-180"
        />
      </>
    ),
  };
  const content = (
    <div className="border-border text-foreground max-w-sm space-y-1 border-t py-2 text-xs leading-relaxed font-normal wrap-anywhere">
      <p>
        Tickets:{" "}
        {availability.map(label).join(" · ") ||
          (english ? "Availability unknown" : "Verfügbarkeit unbekannt")}
      </p>
      <p>
        {english ? "Price:" : "Preis:"}{" "}
        {price ? label(price) : english ? "not specified" : "keine Angabe"}
      </p>
      {(status || price) && (
        <p className="text-muted-foreground">
          {english
            ? "As of the last update. Please check current availability and the final price with the cinema."
            : "Stand beim letzten Abruf. Aktuelle Verfügbarkeit und Endpreis bitte beim Kino prüfen."}
        </p>
      )}
      {!auditorium && (
        <p>{english ? "Screen: not specified" : "Saal: keine Angabe"}</p>
      )}
      <p>
        {english ? "Accessibility:" : "Barrierefreiheit:"}{" "}
        {accessibility.length
          ? accessibility.map(label).join(" · ")
          : english
            ? "no confirmed information"
            : "keine bestätigten Angaben"}
      </p>
      {accessibility.includes("SDH") && (
        <p>
          {english
            ? "SDH: Subtitles for deaf and hard-of-hearing viewers."
            : "SDH: Untertitel für Hörgeschädigte."}
        </p>
      )}
      {accessibility.includes("GRETA") && (
        <p>
          {english
            ? "Please check the GRETA app for the assistance available for this film."
            : "Bitte prüfe in der GRETA-App, welche Hilfen es für diesen Film gibt."}
        </p>
      )}
      {accessibility.includes("Rollstuhlplätze") && (
        <p>
          {english
            ? "Please ask the cinema about available wheelchair spaces."
            : "Bitte frage beim Kino nach freien Rollstuhlplätzen."}
        </p>
      )}
      {notes.length > 0 && (
        <p>
          {english ? "Cinema notes:" : "Hinweise des Kinos:"}{" "}
          {notes.join(" · ")}
        </p>
      )}
    </div>
  );
  return (
    <div
      className={
        compact
          ? `inline-flex max-w-full min-w-0 flex-wrap items-center gap-1 rounded-lg border px-1.5 py-1 text-xs font-semibold tabular-nums ${bookingUrl ? "text-primary bg-primary/5" : "text-muted-foreground"}`
          : "border-border/80 text-foreground inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold"
      }
    >
      {bookingUrl ? (
        <TicketLink
          placement="showing"
          href={bookingUrl}
          aria-label={ariaLabelText}
          title={ariaLabelText}
          className={`hover:text-primary focus-visible:ring-ring inline-flex min-h-7 rounded-md focus-visible:ring-2 focus-visible:outline-none ${timeLayout} ${compact ? "underline" : ""}`}
        >
          {time}
        </TicketLink>
      ) : (
        <span
          aria-label={ariaLabelText}
          title={ariaLabelText}
          className={`inline-flex flex-wrap ${timeLayout}`}
        >
          {time}
          <span
            className={
              compact
                ? "sr-only"
                : "text-muted-foreground text-[10px] font-normal"
            }
          >
            {english ? "Online booking unavailable" : "Kein Buchungslink"}
          </span>
        </span>
      )}
      {price && (
        <span className="text-foreground text-[11px] font-semibold">
          {label(price)}
        </span>
      )}
      {status && (
        <span
          title={english ? "As of the last update" : "Stand beim letzten Abruf"}
          className={`max-w-full rounded-md px-1.5 py-0.5 text-[10px] leading-tight font-semibold wrap-anywhere ${status === "Ausverkauft" ? "bg-destructive/10 text-destructive" : status === "Wenige Plätze" ? "bg-amber-500/15 text-amber-800 dark:text-amber-200" : "bg-muted text-foreground"}`}
        >
          {label(status)}
        </span>
      )}
      {languageMatch && (
        <span
          title={
            english ? "Matches language preference" : "Passt zur Sprachauswahl"
          }
          className="border-primary/50 text-primary inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] leading-none font-semibold whitespace-nowrap"
        >
          <Check aria-hidden="true" className="h-2.5 w-2.5" />
          <span className="sr-only">
            {english
              ? "Matches language preference: "
              : "Passt zur Sprachauswahl: "}
          </span>
          {label(languageMatch)}
        </span>
      )}
      {prominentTags
        .filter((tag) => tag !== languageMatch)
        .map((tag) => {
          const preferred = matchesFormat(
            { dateTime: showing.dateTime, tags: [tag] },
            preferences,
          );
          return (
            <span
              key={tag}
              className="bg-primary/15 text-primary max-w-full rounded-lg px-1.5 py-0.5 text-[10px] leading-tight font-semibold wrap-anywhere"
            >
              {preferred && (
                <>
                  <Check aria-hidden="true" className="mr-0.5 inline size-3" />
                  <span className="sr-only">
                    {english ? "Preferred format: " : "Bevorzugtes Format: "}
                  </span>
                </>
              )}
              {label(tag)}
            </span>
          );
        })}
      {accessibility.map((accessTag) => (
        <span
          key={accessTag}
          className="max-w-full rounded-md bg-teal-600/10 px-1.5 py-0.5 text-[10px] leading-tight font-semibold wrap-anywhere text-teal-800 dark:text-teal-200"
        >
          {compact
            ? label(accessTag).replace(/^(Rollstuhl|Audio|Hör)/, "$1\u00ad")
            : label(accessTag)}
        </span>
      ))}
      <ShortlistButton
        showingId={showing.id}
        dateTime={showing.dateTime}
        description={`${movieName}, ${cinemaName}, ${formattedDate}, ${formattedTime}${english ? "" : " Uhr"}`}
        compact={compact}
      />
      {compact ? (
        <>
          <button type="button" popoverTarget={infoId} {...trigger} />
          <div
            id={infoId}
            popover="auto"
            role="group"
            aria-label={context}
            className="bg-popover text-popover-foreground fixed inset-0 m-auto max-h-[85dvh] w-80 max-w-[90vw] overflow-auto rounded-xl border p-4 shadow-lg backdrop:bg-black/30"
          >
            <button
              type="button"
              popoverTarget={infoId}
              popoverTargetAction="hide"
              aria-label={english ? "Close" : "Schließen"}
              className="hover:bg-muted float-right grid size-8 place-items-center rounded-lg"
            >
              <X className="size-4" />
            </button>
            <p className="text-sm font-semibold">{cinemaName}</p>
            <p className="mb-2 text-xs font-normal">
              {formattedDate} · {formattedTime}
              {english ? "" : " Uhr"}
            </p>
            {auditorium && <p className="mb-2 text-sm">{auditorium}</p>}
            {content}
          </div>
        </>
      ) : (
        <details className="group/info max-w-full min-w-0 open:basis-full">
          <summary {...trigger} />
          {content}
        </details>
      )}
    </div>
  );
};
