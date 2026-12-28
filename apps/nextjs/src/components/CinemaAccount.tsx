"use client";

import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { useContext, useEffect, useState } from "react";
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { Fingerprint } from "lucide-react";

import {
  AccountSyncContext,
  connectPreferences,
  accountRequest as request,
} from "@waslaeuftin/components/AccountSync";
import { connectSearches } from "@waslaeuftin/hooks/useSavedSearches";
import { setAccountSync, useWatchlist } from "@waslaeuftin/hooks/useWatchlist";

type Status = {
  accountId: string | null;
  count: number;
  hasRecovery: boolean;
  pollSync: boolean;
};
const button =
  "min-h-10 rounded-xl border px-3 font-semibold hover:bg-muted disabled:opacity-50";
const primary =
  "min-h-10 rounded-xl bg-primary px-3 font-semibold text-primary-foreground disabled:opacity-50";

export function CinemaAccount() {
  const { movies, temporary, sync, account } = useWatchlist();
  const { state, preferences, preferenceId, searches, searchId } =
    useContext(AccountSyncContext);
  const [status, setStatus] = useState<Status>();
  const syncingSearches = !!searchId && searchId === status?.accountId;
  const syncingPreferences =
    !!preferenceId && preferenceId === status?.accountId;
  const enabled = !!account && account.connectionId === status?.accountId;
  const [backup, setBackup] = useState("");
  const [recovery, setRecovery] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    let active = true;
    setSupported(browserSupportsWebAuthn());
    void request<Status>({ action: "status" })
      .then((data) => {
        if (active) setStatus(data);
      })
      .catch(() => {
        if (active)
          setMessage(
            "Konto nicht erreichbar. Deine lokale Merkliste bleibt verfügbar.",
          );
      });
    return () => {
      active = false;
    };
  }, [account?.connectionId]);
  const act = async (
    action:
      | "register"
      | "login"
      | "logout"
      | "delete"
      | "backup"
      | "recover"
      | "preferences"
      | "searches"
      | "polls"
      | "sync",
  ) => {
    if (
      action === "backup" &&
      status?.hasRecovery &&
      !window.confirm("Neuen Code erstellen? Der bisherige Code wird ungültig.")
    )
      return;
    if (
      (action === "logout" || (action === "sync" && enabled)) &&
      account &&
      (account.add.length || account.remove.length) &&
      !window.confirm(
        "Es gibt noch nicht übertragene Änderungen. Abgleich trotzdem stoppen und Änderungen nur lokal behalten?",
      )
    )
      return;
    if (
      action === "delete" &&
      !window.confirm(
        "Konto mit Filmen, Vorlieben und Suchen löschen? Lokale Suchen und Push-Abos bleiben erhalten. Der Kontozugriff auf Kinoabende geht verloren. Abstimmungen und Stimmen bleiben bis zum Ablauf bestehen.",
      )
    )
      return;
    setBusy(true);
    setMessage("");
    try {
      if (action === "searches") {
        connectSearches(syncingSearches ? null : (status?.accountId ?? null));
      } else if (action === "preferences") {
        connectPreferences(
          syncingPreferences ? null : (status?.accountId ?? null),
        );
      } else if (action === "polls") {
        if (!status?.accountId) return;
        const result = await request<{ pollSync: boolean }>({
          action,
          accountId: status.accountId,
          enabled: !status.pollSync,
        });
        setStatus({ ...status, ...result });
      } else if (action === "sync") {
        setAccountSync(enabled ? null : (status?.accountId ?? null));
      } else if (action === "logout") {
        setStatus(await request<Status>({ action }));
        connectPreferences(null);
        connectSearches(null);
        setBackup("");
        if (enabled) setAccountSync(null);
        setMessage("Abgemeldet. Deine Filme bleiben in diesem Browser.");
      } else {
        const code = action === "recover" ? recovery : undefined;
        const begin = {
          action: "options",
          purpose: action,
          code,
          accountId: status?.accountId,
        };
        const response =
          action === "register" || action === "recover"
            ? await startRegistration({
                optionsJSON:
                  await request<PublicKeyCredentialCreationOptionsJSON>(begin),
              })
            : await startAuthentication({
                optionsJSON:
                  await request<PublicKeyCredentialRequestOptionsJSON>(begin),
              });
        const { code: issued, ...next } = await request<
          Status & { code?: string }
        >({
          action: "verify",
          purpose: action,
          code,
          response,
        });
        setStatus(next);
        if (action !== "backup") {
          connectPreferences(null);
          connectSearches(null);
        }
        setRecovery("");
        setBackup(issued ?? "");
        if (action !== "backup" && account) setAccountSync(null);
        if (action === "recover")
          setMessage(
            "Konto wiederhergestellt. Bitte erstelle einen neuen Einmalcode.",
          );
        if (action === "delete")
          setMessage(
            "Konto gelöscht. Entferne den Passkey auch aus deinem Passwortmanager.",
          );
      }
    } catch (error) {
      if (error instanceof Error && ["409", "401"].includes(error.message)) {
        setStatus(
          await request<Status>({ action: "status" }).catch(() => undefined),
        );
      }
      setMessage(
        action === "polls"
          ? "Kinoabende konnten nicht verbunden oder getrennt werden. Bitte erneut versuchen."
          : action === "sync" ||
              action === "preferences" ||
              action === "searches"
            ? "Abgleich konnte nicht geändert werden. Prüfe deinen Browserspeicher."
            : action === "recover"
              ? "Code ungültig, bereits verwendet oder Passkey nicht bestätigt."
              : action === "logout"
                ? "Abmelden fehlgeschlagen. Bitte erneut versuchen."
                : "Passkey nicht bestätigt. Bitte versuche es erneut.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="bg-card space-y-3 rounded-2xl border p-4 text-sm">
      <h2 className="flex items-center gap-2 font-semibold">
        <Fingerprint className="text-primary size-5" />
        {status?.accountId
          ? "Angemeldet mit Passkey"
          : "Merkliste auf mehreren Geräten"}
      </h2>
      {status?.accountId ? (
        <>
          <p role="status">
            {enabled
              ? state === "failed"
                ? "Abgleich fehlgeschlagen. Wir versuchen es erneut."
                : state === "synced"
                  ? "Automatischer Abgleich aktiv"
                  : "Merkliste wird abgeglichen…"
              : `${status.count} im Konto · ${movies.length} in diesem Browser`}
          </p>
          <p className="text-muted-foreground">
            {enabled
              ? "Gespeicherte und entfernte Filme werden auf allen verbundenen Geräten aktualisiert. Beim Stoppen bleiben beide Listen erhalten."
              : "Beim Aktivieren führen wir die Listen zusammen. Danach gilt das Hinzufügen und Entfernen von Katalogfilmen auf allen verbundenen Geräten."}
            {sync && " Änderungen gelten auch für deine Trackerr-Merkliste."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={primary}
              disabled={temporary || busy}
              onClick={() => act("sync")}
            >
              {enabled ? "Abgleich stoppen" : "Automatisch abgleichen"}
            </button>
            <button
              className={button}
              disabled={busy}
              onClick={() => act("logout")}
            >
              Abmelden
            </button>
          </div>
          <div className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">Vorlieben</h3>
            <p className="text-muted-foreground">
              Gespeicherte Gebiete mit Koordinaten und Radius, Kinos, Sprache,
              Format, Genres und Programmeinstellungen zusammenführen. Dein
              aktueller Standort wird nicht abgeglichen.
            </p>
            <button
              className={button}
              disabled={busy || temporary}
              onClick={() => act("preferences")}
            >
              {syncingPreferences
                ? "Vorlieben nicht mehr abgleichen"
                : "Vorlieben abgleichen"}
            </button>
            {syncingPreferences && (
              <p role="status">
                {preferences === "failed"
                  ? "Abgleich fehlgeschlagen. Wir versuchen es erneut."
                  : preferences === "pending"
                    ? "Vorlieben werden abgeglichen…"
                    : "Vorlieben abgeglichen"}
              </p>
            )}
          </div>
          <div className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">Gespeicherte Suchen</h3>
            <p className="text-muted-foreground">
              Bis zu 10 Suchen zusammenführen. Löschen gilt auf allen
              verbundenen Geräten. Push und gelesene Treffer bleiben pro Browser
              getrennt.
            </p>
            <button
              className={button}
              disabled={busy || temporary}
              onClick={() => act("searches")}
            >
              {syncingSearches
                ? "Suchen nicht mehr abgleichen"
                : "Suchen abgleichen"}
            </button>
            {syncingSearches && (
              <p role="status">
                {searches === "full"
                  ? "Zusammen sind es mehr als 10 Suchen. Entferne eine Suche unter Kino-Abos, um fortzufahren."
                  : searches === "failed"
                    ? "Abgleich fehlgeschlagen. Wir versuchen es erneut."
                    : searches === "pending"
                      ? "Suchen werden abgeglichen…"
                      : "Suchen abgeglichen"}
              </p>
            )}
          </div>
          <div className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">Kinoabende</h3>
            <p className="text-muted-foreground">
              Neue Abstimmungen und Stimmen für diese Anmeldung automatisch
              verbinden. Bestehende kannst du einzeln hinzufügen. Beim Trennen
              bleiben sie im Konto.
            </p>
            <button
              className={button}
              disabled={busy}
              onClick={() => act("polls")}
            >
              {status.pollSync ? "Kinoabende trennen" : "Kinoabende verbinden"}
            </button>
          </div>
          <div className="border-t pt-3">
            <h3 className="font-semibold">Kontowiederherstellung</h3>
            {backup ? (
              <>
                <p className="my-2">
                  Speichere diesen Einmalcode getrennt vom Passkey. Wer ihn
                  kennt, kann dein Konto übernehmen. Er wird nur jetzt
                  angezeigt.
                </p>
                <code
                  className="bg-muted block rounded-lg p-3 break-all select-all"
                  data-sentry-mask
                >
                  {backup}
                </code>
                <button
                  className="text-primary min-h-10 font-semibold"
                  onClick={() => setBackup("")}
                >
                  Code gesichert und ausblenden
                </button>
              </>
            ) : (
              <>
                <p className="text-muted-foreground mt-1">
                  {status.hasRecovery
                    ? "Ein Einmalcode ist aktiv. Ein neuer Code ersetzt ihn."
                    : "Mit einem Einmalcode kannst du einen verlorenen Passkey ersetzen."}
                </p>
                <button
                  className="text-primary min-h-10 font-semibold"
                  disabled={busy}
                  onClick={() => act("backup")}
                >
                  {status.hasRecovery
                    ? "Neuen Einmalcode erstellen"
                    : "Einmalcode erstellen"}
                </button>
              </>
            )}
          </div>
          <details className="text-muted-foreground text-xs">
            <summary className="cursor-pointer">Konto verwalten</summary>
            <p className="my-2">
              Beim Abmelden und Löschen bleiben lokale Filme auf diesem Gerät.
              Zum Löschen brauchst du deinen Passkey.
            </p>
            <button
              className="text-destructive min-h-10 font-semibold"
              disabled={busy}
              onClick={() => act("delete")}
            >
              Konto löschen
            </button>
          </details>
        </>
      ) : (
        status && (
          <>
            <p className="text-muted-foreground">
              Ohne Konto bleibt deine Liste hier. Mit einem Passkey kannst du
              sie auf anderen Geräten abgleichen. Ohne E-Mail oder Passwort.
            </p>
            {supported ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={primary}
                    disabled={busy}
                    onClick={() => act("login")}
                  >
                    Mit Passkey anmelden
                  </button>
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => act("register")}
                  >
                    Konto erstellen
                  </button>
                </div>
                <details>
                  <summary className="text-primary cursor-pointer font-semibold">
                    Passkey verloren?
                  </summary>
                  <p className="text-muted-foreground my-2">
                    Mit deinem zuvor gesicherten Einmalcode ersetzt du den alten
                    Passkey und meldest alle Geräte ab. Ohne Code oder Passkey
                    ist keine Wiederherstellung möglich.
                  </p>
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act("recover");
                    }}
                  >
                    <label className="block">
                      Einmalcode
                      <input
                        className="mt-1 block w-full rounded-xl border px-3 py-2 text-base"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={80}
                        value={recovery}
                        onChange={(e) => setRecovery(e.target.value)}
                      />
                    </label>
                    <button
                      className={button}
                      disabled={busy || !recovery.trim()}
                    >
                      Neuen Passkey einrichten
                    </button>
                  </form>
                </details>
              </>
            ) : (
              <p>Dieser Browser unterstützt keine Passkeys.</p>
            )}
          </>
        )
      )}
      {temporary && (
        <p role="alert">
          Browserspeicher blockiert. Änderungen gelten nur für diesen Besuch.
        </p>
      )}
      {(message || busy) && (
        <p role="status">{busy ? "Einen Moment…" : message}</p>
      )}
    </section>
  );
}
