"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { Link2, RefreshCw } from "lucide-react";

import {
  connectionId,
  syncWatchlist,
  trackerrRequest,
} from "@waslaeuftin/helpers/trackerr";
import {
  readWatchlist,
  storeWatchlist,
  useWatchlist,
} from "@waslaeuftin/hooks/useWatchlist";

type Status =
  | "local"
  | "syncing"
  | "synced"
  | "failed"
  | "revoked"
  | "denied"
  | "error"
  | "disconnected";
const StatusContext = createContext<Status>("local");

// The programme and movie pages also have bookmarks. Keep one sync loop
// across page transitions, rather than waiting for the next watchlist visit.
export function TrackerrProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>("local");
  useEffect(() => {
    const url = new URL(location.href);
    const result = url.searchParams.get("trackerr");
    if (url.pathname === "/merkliste" && result) {
      url.searchParams.delete("trackerr");
      history.replaceState(history.state, "", url);
      if (result === "denied") setStatus("denied");
      if (result === "disconnected") setStatus("disconnected");
      if (result === "failed" || (result === "connected" && !connectionId()))
        setStatus("error");
    }
    let running = false;
    let disposed = false;
    const sync = async () => {
      const id = connectionId();
      if (disposed || running || !id || document.hidden) return;
      running = true;
      setStatus("syncing");
      try {
        const run = () => syncWatchlist(id);
        const next = await (navigator.locks
          ? navigator.locks.request("trackerr-sync", run)
          : run());
        if (!disposed) setStatus(next);
      } catch {
        if (!disposed) setStatus("failed");
      } finally {
        running = false;
      }
    };
    const update = () => {
      if (connectionId()) void sync();
      else if (readWatchlist().sync) {
        const local = readWatchlist();
        if (!local.temporary) {
          try {
            storeWatchlist(local.movies);
          } catch {
            /* Keep the browser copy. */
          }
        }
        setStatus("revoked");
      } else
        setStatus((current) =>
          current === "synced" || current === "syncing" || current === "failed"
            ? "disconnected"
            : current,
        );
    };
    update();
    const timer = setInterval(update, 60000);
    window.addEventListener("watchlist-edit", update);
    window.addEventListener("online", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("watchlist-edit", update);
      window.removeEventListener("online", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return (
    <StatusContext.Provider value={status}>{children}</StatusContext.Provider>
  );
}

const messages = {
  local: "Deine Merkliste bleibt in diesem Browser. Kein Konto nötig.",
  syncing: "Merkliste wird synchronisiert…",
  synced: "Mit Trackerr synchronisiert",
  failed: "Abgleich fehlgeschlagen. Deine Änderungen bleiben hier gespeichert.",
  revoked:
    "Trackerr-Verbindung abgelaufen oder widerrufen. Deine Merkliste bleibt hier erhalten.",
  denied: "Verbindung abgelehnt. Deine Merkliste bleibt lokal.",
  error: "Verbindung nicht möglich. Bitte versuche es erneut.",
  disconnected: "Verbindung getrennt. Beide Merklisten bleiben erhalten.",
};

export function TrackerrControls({ enabled }: { enabled: boolean }) {
  const status = useContext(StatusContext);
  const { temporary, movies } = useWatchlist();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const linked =
    status === "synced" || status === "syncing" || status === "failed";
  const local = movies.filter((m) => !m.tmdbId).length;
  if (!enabled)
    return (
      <p className="text-muted-foreground text-sm">
        {temporary
          ? "Speichern im Browser blockiert. Änderungen gelten nur für diesen Besuch."
          : messages.local}
      </p>
    );
  const act = async () => {
    setBusy(true);
    setError(false);
    try {
      const id = connectionId();
      if (linked && !id) {
        location.reload();
        return;
      }
      if (linked && id) {
        const response = await trackerrRequest("disconnect", {
          connectionId: id,
          add: [],
          remove: [],
        });
        if (!response.ok) throw new Error();
        const current = readWatchlist();
        if (!current.temporary) storeWatchlist(current.movies);
        location.replace("/merkliste?trackerr=disconnected");
      } else {
        const response = await trackerrRequest("start");
        if (!response.ok) throw new Error();
        const { url } = (await response.json()) as { url: string };
        location.assign(url);
      }
    } catch {
      setBusy(false);
      setError(true);
    }
  };
  return (
    <section className="bg-card space-y-2 rounded-2xl border p-4 text-sm">
      <div className="flex items-center gap-2 font-semibold">
        <Link2 className="text-primary size-4 shrink-0" />
        <span role="status">{linked ? messages[status] : "Trackerr"}</span>
      </div>
      <p className="text-muted-foreground">
        {linked
          ? "Änderungen gelten in beiden Apps. Beim Trennen bleiben beide Listen erhalten."
          : "Verbinde beide Merklisten. Gespeicherte Filme werden zusammengeführt. Danach gelten Hinzufügen und Entfernen in beiden Apps. Dein Tagebuch und deine Bewertungen bleiben privat."}
      </p>
      {!!local && (
        <p className="text-muted-foreground text-xs">
          Nur hier gespeichert: {local} {local === 1 ? "Film" : "Filme"} ohne
          TMDB-ID.
        </p>
      )}
      {temporary && (
        <p role="alert">
          Browserspeicher nicht verfügbar. Änderungen gelten nur für diesen
          Besuch.
        </p>
      )}
      {!linked && status !== "local" && <p role="status">{messages[status]}</p>}
      {error && (
        <p role="alert">
          {linked
            ? "Trennen fehlgeschlagen. Bitte erneut versuchen oder die Freigabe in Trackerr widerrufen."
            : messages.error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {linked && (
          <button
            className="text-primary inline-flex min-h-10 items-center gap-1 font-semibold disabled:opacity-60"
            disabled={busy || status === "syncing" || temporary}
            onClick={() => window.dispatchEvent(new Event("watchlist-edit"))}
          >
            <RefreshCw className="size-4" />
            Jetzt abgleichen
          </button>
        )}
        <button
          className={`min-h-10 rounded-xl px-3 text-sm font-semibold disabled:opacity-50 ${linked ? "hover:bg-muted border" : "bg-primary text-primary-foreground"}`}
          disabled={busy || (!linked && temporary)}
          onClick={act}
        >
          {linked ? "Verbindung trennen" : "Mit Trackerr verbinden"}
        </button>
      </div>
    </section>
  );
}
