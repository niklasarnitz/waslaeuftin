"use client";

import { useState } from "react";
import Link from "next/link";
import { BellPlus } from "lucide-react";

import type { Search } from "@waslaeuftin/helpers/savedSearch";
import type { Programme } from "@waslaeuftin/hooks/useProgramme";
import { searchKey } from "@waslaeuftin/helpers/savedSearch";
import {
  loadMatches,
  saveSearches,
  useSavedSearches,
} from "@waslaeuftin/hooks/useSavedSearches";
import { useEnglish } from "@waslaeuftin/lib/language";

export function SaveSearch({ programme }: { programme: Programme }) {
  const english = useEnglish();
  const searches = useSavedSearches();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cinemas = [...programme.filteredCinemas].sort((a, b) => a.id - b.id);
  if (!cinemas.length) return null;
  const criteria = {
    title: title.trim(),
    cinemaIds: cinemas.map((c) => c.id),
    selectedTags: [...programme.filters.selectedTags].sort(),
    timeWindow: programme.filters.timeWindow,
  };
  const exists = searches.some((s) => searchKey(s) === searchKey(criteria));
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const search: Search = {
        ...criteria,
        id: crypto.randomUUID(),
        frequency: "off",
      };
      const matches = await loadMatches(search);
      saveSearches((current) => {
        if (current.some((s) => searchKey(s) === searchKey(search)))
          return current;
        if (current.length >= 10) throw new Error();
        return [
          {
            ...search,
            cinemas: cinemas.map((c) => c.name),
            seen: matches.map((m) => m.id),
          },
          ...current,
        ];
      });
    } catch {
      setError(
        english
          ? "Could not save. Check your connection and browser storage."
          : "Speichern fehlgeschlagen. Prüfe Verbindung und Browserspeicher.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 border-t pt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label={
            english ? "Film title to search for" : "Filmtitel für die Suche"
          }
          placeholder={
            english ? "Film title (optional)" : "Filmtitel (optional)"
          }
          className="bg-background h-10 w-full rounded-lg border px-3 sm:w-60"
          value={title}
          maxLength={100}
          disabled={busy}
          onChange={(e) => setTitle(e.target.value)}
        />
        {exists || searches.length >= 10 ? (
          <Link
            className="text-primary inline-flex min-h-10 items-center font-semibold hover:underline"
            href="/merkliste#kino-abos"
          >
            {exists
              ? english
                ? "Saved · Open cinema alerts"
                : "Gespeichert · Kino-Abos öffnen"
              : english
                ? "10 searches saved · Manage"
                : "10 Suchen gespeichert · Verwalten"}{" "}
            →
          </Link>
        ) : cinemas.length > 100 ? (
          <p>
            {english
              ? "Select no more than 100 cinemas."
              : "Wähle höchstens 100 Kinos aus."}
          </p>
        ) : (
          <button
            type="button"
            onClick={save}
            disabled={busy}
            className="bg-primary text-primary-foreground inline-flex min-h-10 items-center gap-2 rounded-lg px-3 font-semibold disabled:opacity-60"
          >
            <BellPlus aria-hidden className="size-4" />
            {busy
              ? english
                ? "Saving…"
                : "Wird gespeichert…"
              : english
                ? "Save search"
                : "Suche speichern"}
          </button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        {cinemas.length === 1
          ? cinemas[0]?.name
          : `${cinemas.length} ${english ? "cinemas" : "Kinos"}`}{" "}
        ·{" "}
        {english
          ? "Current filters for the next 7 days. Find new showtimes in your watchlist."
          : "Aktuelle Filter für die nächsten 7 Tage. Neue Termine findest du in der Merkliste."}
      </p>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
