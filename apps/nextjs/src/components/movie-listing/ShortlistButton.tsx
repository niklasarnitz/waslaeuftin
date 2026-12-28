"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Check, Plus } from "lucide-react";

import {
  MAX_SHORTLIST,
  toggleShowing,
  useShowingSelection,
} from "@waslaeuftin/hooks/useShortlist";
import { useEnglish } from "@waslaeuftin/lib/language";

const noSubscription = () => () => undefined;

export const ShortlistButton = ({
  showingId,
  dateTime,
  description,
  compact,
}: {
  showingId: number;
  dateTime: Date | string;
  /** Names the screening for assistive technology. */
  description: string;
  compact: boolean;
}) => {
  const english = useEnglish();
  const selection = useShowingSelection(showingId);
  const [refused, setRefused] = useState(false);
  const isUpcoming = () => new Date(dateTime).getTime() > Date.now();
  // The server's clock is not the visitor's, so past starts are only dropped
  // in the browser. Hydration then always matches.
  const upcoming = useSyncExternalStore(noSubscription, isUpcoming, () => true);
  if (!upcoming) return null;
  // Otherwise the message would return when the shortlist fills up again.
  if (refused && selection !== "full") setRefused(false);

  const selected = selection === "selected";
  const Icon = selected ? Check : Plus;
  return (
    <>
      <button
        type="button"
        // The label stays the same; `aria-pressed` announces the state.
        aria-label={
          english
            ? `Cinema night: select ${description}`
            : `Kinoabend: ${description} auswählen`
        }
        aria-pressed={selected}
        title={
          selected
            ? english
              ? "Remove from cinema night"
              : "Aus dem Kinoabend entfernen"
            : english
              ? "Add to cinema night"
              : "Zum Kinoabend hinzufügen"
        }
        onClick={() =>
          // The screening may have started since the page was opened; the
          // state change then renders again and drops the button.
          setRefused(!isUpcoming() || !toggleShowing(showingId))
        }
        className={`focus-visible:ring-ring inline-flex min-h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-md border px-1 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-muted"}`}
      >
        <Icon aria-hidden="true" className="size-3.5" />
        {!compact && (english ? "Cinema night" : "Kinoabend")}
      </button>
      {refused && selection === "full" && (
        <p
          role="alert"
          className="text-foreground basis-full text-[11px] leading-tight font-normal wrap-anywhere"
        >
          {english
            ? `At most ${MAX_SHORTLIST} screenings.`
            : `Höchstens ${MAX_SHORTLIST} Vorstellungen.`}{" "}
          <Link href="/kinoabend" prefetch={false} className="underline">
            {english ? "View cinema night" : "Kinoabend ansehen"}
          </Link>
        </p>
      )}
    </>
  );
};
