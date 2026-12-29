"use client";

import { useContext, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronRight, Trash2 } from "lucide-react";

import type { SavedSearch } from "@waslaeuftin/hooks/useSavedSearches";
import { AccountSyncContext } from "@waslaeuftin/components/AccountSync";
import { scheduleDateKey } from "@waslaeuftin/core/date";
import { syncAlerts } from "@waslaeuftin/helpers/browserPush";
import { searchTagLabel } from "@waslaeuftin/helpers/savedSearch";
import { movieWeekPath } from "@waslaeuftin/helpers/seo";
import {
  currentSearches,
  loadMatches,
  saveSearches,
  useSavedSearches,
} from "@waslaeuftin/hooks/useSavedSearches";
import { useEnglish } from "@waslaeuftin/lib/language";

const date = (english: boolean, timeZone: string) =>
  new Intl.DateTimeFormat(english ? "en-GB" : "de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
const frequencies = {
  off: "Push aus",
  instant: "Alle 10 Min. · 8–22 Uhr",
  daily: "Neue Termine täglich ab 8 Uhr",
  weekly: "Wochenprogramm montags ab 8 Uhr",
};
const englishFrequencies: typeof frequencies = {
  off: "Push off",
  instant: "Every 10 min · 08:00–22:00",
  daily: "New showtimes daily from 08:00",
  weekly: "Weekly programme on Mondays from 08:00",
};

function Results({ search }: { search: SavedSearch }) {
  const english = useEnglish();
  const [limit, setLimit] = useState(3);
  const [error, setError] = useState(false);
  const query = useQuery({
    queryKey: ["kino-abo", search.id],
    queryFn: () => loadMatches(search),
    refetchInterval: 300000,
    retry: 1,
  });
  if (query.isPending)
    return <p role="status">{english ? "Searching…" : "Suche läuft…"}</p>;
  if (query.isError)
    return (
      <p role="alert">
        {english ? "Search failed." : "Suche fehlgeschlagen."}{" "}
        <button className="underline" onClick={() => void query.refetch()}>
          {english ? "Try again" : "Erneut versuchen"}
        </button>
      </p>
    );
  const seen = new Set(search.seen);
  const matches = query.data.filter((m) => Date.parse(m.dateTime) > Date.now());
  const fresh = matches.filter((m) => !seen.has(m.id));
  const ordered = [...fresh, ...matches.filter((m) => seen.has(m.id))];
  if (!matches.length)
    return (
      <p className="text-muted-foreground">
        {english
          ? "No matching showtimes in the next 7 days."
          : "Keine passenden Termine in den nächsten 7 Tagen."}
      </p>
    );
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold" role="status">
          {matches.length}{" "}
          {english
            ? matches.length === 1
              ? "showtime"
              : "showtimes"
            : matches.length === 1
              ? "Termin"
              : "Termine"}
          {fresh.length > 0 && ` · ${fresh.length} ${english ? "new" : "neu"}`}
        </span>
        {fresh.length > 0 && (
          <button
            className="text-primary min-h-8 hover:underline"
            onClick={() => {
              try {
                saveSearches((current) =>
                  current.map((s) =>
                    s.id === search.id
                      ? { ...s, seen: matches.map((m) => m.id) }
                      : s,
                  ),
                );
              } catch {
                setError(true);
              }
            }}
          >
            {english ? "Mark as seen" : "Als gesehen markieren"}
          </button>
        )}
      </div>
      {error && (
        <p role="alert">
          {english
            ? "Browser storage unavailable."
            : "Browserspeicher nicht verfügbar."}
        </p>
      )}
      <ul className="divide-y">
        {ordered.slice(0, limit).map((match) => (
          <li key={match.id}>
            <Link
              className="hover:text-primary flex items-center justify-between gap-2 py-2"
              prefetch={false}
              href={movieWeekPath(
                match.movieId,
                [match.slug],
                scheduleDateKey(match.dateTime, match.timeZone),
              )}
            >
              <span className="min-w-0 wrap-anywhere">
                <strong>{match.name}</strong>
                {!seen.has(match.id) && (
                  <span className="bg-primary/10 text-primary ml-2 rounded-md px-1.5 py-0.5 text-xs font-semibold">
                    {english ? "New" : "Neu"}
                  </span>
                )}
                <span className="text-muted-foreground block text-xs">
                  {date(english, match.timeZone).format(
                    new Date(match.dateTime),
                  )}{" "}
                  · {match.cinema}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      {matches.length > limit && (
        <button
          className="text-primary min-h-9 text-xs font-semibold hover:underline"
          onClick={() => setLimit(limit + 20)}
        >
          {english ? "Show more showtimes" : "Weitere Termine anzeigen"}
        </button>
      )}
    </div>
  );
}

export function KinoAbos() {
  const english = useEnglish();
  const { searchId } = useContext(AccountSyncContext);
  const searches = useSavedSearches();
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState("");
  const [error, setError] = useState("");
  const config = useQuery({
    queryKey: ["kino-abo-config"],
    enabled: !!searches.length,
    queryFn: async () => {
      if (!(
        "serviceWorker" in navigator &&
        "PushManager" in window &&
        "Notification" in window
      ))
        return null;
      const response = await fetch("/api/kino-abo");
      if (!response.ok) throw new Error();
      return ((await response.json()) as { publicKey: string | null })
        .publicKey;
    },
    retry: 1,
  });
  const update = async (
    search: SavedSearch,
    frequency: SavedSearch["frequency"] | null,
  ) => {
    setBusy(true);
    setError("");
    const change = (current: SavedSearch[]) =>
      current.flatMap((s) =>
        s.id !== search.id ? [s] : frequency ? [{ ...s, frequency }] : [],
      );
    const commit = async () => {
      const latest = currentSearches();
      const target = latest.find((s) => s.id === search.id);
      if (!target) return;
      // A lost enable response can leave a server alert locally marked off.
      // Removal checks only an existing device subscription, never prompting.
      const synced = await syncAlerts(
        change(latest),
        config.data ?? null,
        !!frequency && frequency !== "off",
        [target.id],
      );
      saveSearches((current) =>
        change(current).map((s) => {
          const updated = synced.find((item) => item.id === s.id);
          return updated ? { ...s, pushUntil: updated.pushUntil } : s;
        }),
      );
    };
    try {
      // Serialize subscription replacement with remote deletions in other tabs.
      if (navigator.locks) await navigator.locks.request("search-edit", commit);
      else await commit();
      setDeleting("");
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message === "too-broad"
          ? english
            ? "Too many results for push notifications. Narrow your search to fewer cinemas or a film title."
            : "Zu viele Treffer für Push. Grenze die Suche auf weniger Kinos oder einen Filmtitel ein."
          : typeof Notification !== "undefined" &&
              Notification.permission === "denied"
            ? english
              ? "Push notifications are blocked. Allow notifications in your browser settings."
              : "Push ist blockiert. Erlaube Mitteilungen in den Browsereinstellungen."
            : english
              ? "Could not apply change. Check your connection and browser storage, then try again."
              : "Änderung fehlgeschlagen. Prüfe Verbindung und Browserspeicher und versuche es erneut.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section id="kino-abos" className="scroll-mt-24 space-y-3 text-sm">
      <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight">
        <Bell aria-hidden className="text-primary size-5" />{" "}
        {english ? "Cinema alerts" : "Kino-Abos"}
        {searches.length > 0 && ` · ${searches.length}`}
      </h2>
      {!searches.length ? (
        <p className="text-muted-foreground">
          {english ? "Save a search under Filters in the" : "Speichere im"}{" "}
          <Link href="/" className="text-primary font-semibold hover:underline">
            {english ? "programme" : "Programm"}
          </Link>{" "}
          {english
            ? "to find new showtimes for your cinemas here."
            : "unter „Filter“ eine Suche. Hier findest du neue Termine für deine Kinos."}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">
            {english
              ? "Next 7 days · New showtimes first."
              : "Nächste 7 Tage · Neue Termine zuerst."}{" "}
            {config.data
              ? english
                ? "For push notifications, we store your chosen search on our server for 180 days. Notifications are delivered through your browser’s push service."
                : "Für Push speichern wir die gewählte Suche 180 Tage auf unserem Server. Mitteilungen kommen über den Push-Dienst deines Browsers."
              : config.isError
                ? english
                  ? "Could not load push settings."
                  : "Push-Einstellungen konnten nicht geladen werden."
                : !config.isPending &&
                  (english
                    ? "Push notifications are currently unavailable."
                    : "Push ist derzeit nicht verfügbar.")}
          </p>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="grid items-start gap-3 md:grid-cols-2">
            {searches.map((s) => (
              <article
                key={s.id}
                className="bg-card min-w-0 space-y-3 rounded-2xl border p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 wrap-anywhere">
                    <h3 className="text-base font-bold">
                      {[
                        s.title,
                        ...s.selectedTags.map((tag) =>
                          searchTagLabel(tag, english),
                        ),
                        s.timeWindow !== "all" &&
                          (english
                            ? `from ${s.timeWindow}:00`
                            : `ab ${s.timeWindow} Uhr`),
                      ]
                        .filter(Boolean)
                        .join(" · ") ||
                        (english ? "All screenings" : "Alle Vorstellungen")}
                    </h3>
                    {s.cinemas.length > 2 ? (
                      <details className="text-muted-foreground text-xs">
                        <summary className="cursor-pointer py-1">
                          {s.cinemas.length} {english ? "cinemas" : "Kinos"}
                        </summary>
                        {s.cinemas.join(" · ")}
                      </details>
                    ) : (
                      <p className="text-muted-foreground text-xs">
                        {s.cinemas.join(" · ")}
                      </p>
                    )}
                  </div>
                  <button
                    aria-label={english ? "Delete search" : "Suche löschen"}
                    disabled={busy}
                    onClick={() => setDeleting(s.id)}
                    className="hover:bg-muted grid size-9 shrink-0 place-items-center rounded-lg"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
                {deleting === s.id && (
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      {searchId
                        ? english
                          ? "Delete this search and subscription on all connected devices at the next sync?"
                          : "Suche und Abo auf allen verbundenen Geräten beim nächsten Abgleich löschen?"
                        : english
                          ? "Delete search and subscription?"
                          : "Suche und Abo löschen?"}
                    </span>
                    <button
                      disabled={busy}
                      className="text-destructive min-h-9 font-semibold"
                      onClick={() => update(s, null)}
                    >
                      {english ? "Delete" : "Löschen"}
                    </button>
                    <button disabled={busy} onClick={() => setDeleting("")}>
                      {english ? "Cancel" : "Abbrechen"}
                    </button>
                  </div>
                )}
                <Results search={s} />
                {(config.data || s.frequency !== "off") && (
                  <label className="block space-y-1 border-t pt-3 text-xs font-medium">
                    <span>
                      {english
                        ? "Notifications (Berlin time)"
                        : "Benachrichtigungen (Berliner Zeit)"}
                      {s.frequency !== "off" &&
                        typeof Notification !== "undefined" &&
                        Notification.permission !== "granted" &&
                        (english
                          ? " · blocked in browser"
                          : " · im Browser blockiert")}
                    </span>
                    <select
                      className="bg-background h-10 w-full min-w-0 rounded-lg border px-2"
                      disabled={busy}
                      value={s.frequency}
                      onChange={(e) =>
                        update(s, e.target.value as SavedSearch["frequency"])
                      }
                    >
                      {Object.entries(
                        english ? englishFrequencies : frequencies,
                      ).map(([value, label]) => (
                        <option
                          key={value}
                          value={value}
                          disabled={!config.data && value !== "off"}
                        >
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
