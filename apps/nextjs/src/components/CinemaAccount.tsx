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
  accountSessionChanged,
  AccountSyncContext,
  checkAccountStatus,
  connectPreferences,
  hasPendingChanges,
  accountRequest as request,
} from "@waslaeuftin/components/AccountSync";
import { connectSearches } from "@waslaeuftin/hooks/useSavedSearches";
import { setAccountSync, useWatchlist } from "@waslaeuftin/hooks/useWatchlist";
import { useEnglish } from "@waslaeuftin/lib/language";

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
  const english = useEnglish();
  const t = (de: string, en: string) => (english ? en : de);
  const { movies, temporary, sync, account } = useWatchlist();
  const {
    state,
    preferences,
    preferenceId,
    searches,
    searchId,
    authenticationRequired,
    sessionRevision,
  } = useContext(AccountSyncContext);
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
    void checkAccountStatus<Status>(authenticationRequired)
      .then((data) => {
        if (active && data) setStatus(data);
      })
      .catch(() => {
        if (active)
          setMessage(
            english
              ? "Account unavailable. Your local watchlist is still available."
              : "Konto nicht erreichbar. Deine lokale Merkliste bleibt verfügbar.",
          );
      });
    return () => {
      active = false;
    };
  }, [account?.connectionId, english, authenticationRequired, sessionRevision]);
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
      !window.confirm(
        t(
          "Neuen Code erstellen? Der bisherige Code wird ungültig.",
          "Create a new code? The previous code will no longer work.",
        ),
      )
    )
      return;
    if (
      ((action === "logout" && hasPendingChanges()) ||
        (action === "sync" &&
          enabled &&
          account.add.length + account.remove.length > 0)) &&
      !window.confirm(
        t(
          "Es gibt noch nicht übertragene Änderungen. Abgleich trotzdem stoppen und Änderungen nur lokal behalten?",
          "Some changes have not been synced yet. Stop syncing anyway and keep these changes only locally?",
        ),
      )
    )
      return;
    if (
      action === "delete" &&
      !window.confirm(
        t(
          "Konto mit Filmen, Vorlieben und Suchen löschen? Lokale Suchen und Push-Abos bleiben erhalten. Der Kontozugriff auf Kinoabende geht verloren. Abstimmungen und Stimmen bleiben bis zum Ablauf bestehen.",
          "Delete your account, films, preferences and searches? Local searches and push subscriptions will remain. Account access to movie nights will be lost. Polls and votes remain until they expire.",
        ),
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
        accountSessionChanged(null);
        setBackup("");
        setMessage(
          t(
            "Abgemeldet. Deine Filme bleiben in diesem Browser.",
            "Signed out. Your films remain in this browser.",
          ),
        );
      } else {
        const code = action === "recover" ? recovery : undefined;
        const begin = {
          action: "options",
          purpose: action,
          code,
          accountId: authenticationRequired ? undefined : status?.accountId,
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
          // Reauthentication of the same account must keep pending removals
          // and preference baselines. A different account inherits no queues.
          accountSessionChanged(next.accountId);
        }
        setRecovery("");
        setBackup(issued ?? "");
        if (action === "recover")
          setMessage(
            t(
              "Konto wiederhergestellt. Bitte erstelle einen neuen Einmalcode.",
              "Account recovered. Please create a new one-time code.",
            ),
          );
        if (action === "delete")
          setMessage(
            t(
              "Konto gelöscht. Entferne den Passkey auch aus deinem Passwortmanager.",
              "Account deleted. Remove the passkey from your password manager too.",
            ),
          );
      }
    } catch (error) {
      const signingIn =
        action === "login" || action === "register" || action === "recover";
      if (
        signingIn ||
        (error instanceof Error && ["409", "401"].includes(error.message))
      ) {
        const current = await checkAccountStatus<Status>(
          signingIn || authenticationRequired,
        ).catch(() => undefined);
        if (current) setStatus(current);
        // The server signed us in, but its response got lost.
        if (signingIn && current?.accountId) {
          setRecovery("");
          return;
        }
      }
      setMessage(
        action === "polls"
          ? t(
              "Kinoabende konnten nicht verbunden oder getrennt werden. Bitte erneut versuchen.",
              "Could not connect or disconnect movie nights. Please try again.",
            )
          : action === "sync" ||
              action === "preferences" ||
              action === "searches"
            ? t(
                "Abgleich konnte nicht geändert werden. Prüfe deinen Browserspeicher.",
                "Could not change sync settings. Check your browser storage.",
              )
            : action === "recover"
              ? t(
                  "Code ungültig, bereits verwendet oder Passkey nicht bestätigt.",
                  "Code invalid, already used, or passkey not confirmed.",
                )
              : action === "logout"
                ? t(
                    "Abmelden fehlgeschlagen. Bitte erneut versuchen.",
                    "Sign-out failed. Please try again.",
                  )
                : t(
                    "Passkey nicht bestätigt. Bitte versuche es erneut.",
                    "Passkey not confirmed. Please try again.",
                  ),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="bg-card space-y-3 rounded-2xl border p-4 text-sm">
      <h2 className="flex items-center gap-2 font-semibold">
        <Fingerprint className="text-primary size-5" />
        {!authenticationRequired && status?.accountId
          ? t("Angemeldet mit Passkey", "Signed in with a passkey")
          : t(
              "Merkliste auf mehreren Geräten",
              "Your watchlist across devices",
            )}
      </h2>
      {!authenticationRequired && status?.accountId ? (
        <>
          <p role="status">
            {enabled
              ? state === "failed"
                ? t(
                    "Abgleich fehlgeschlagen. Wir versuchen es erneut.",
                    "Sync failed. We will try again.",
                  )
                : state === "synced"
                  ? t("Automatischer Abgleich aktiv", "Automatic sync enabled")
                  : t("Merkliste wird abgeglichen…", "Syncing watchlist…")
              : english
                ? `${status.count} in your account · ${movies.length} in this browser`
                : `${status.count} im Konto · ${movies.length} in diesem Browser`}
          </p>
          <p className="text-muted-foreground">
            {enabled
              ? t(
                  "Gespeicherte und entfernte Filme werden auf allen verbundenen Geräten aktualisiert. Beim Stoppen bleiben beide Listen erhalten.",
                  "Saved and removed films are updated on all connected devices. Both lists are kept when you stop syncing.",
                )
              : t(
                  "Beim Aktivieren führen wir die Listen zusammen. Danach gilt das Hinzufügen und Entfernen von Katalogfilmen auf allen verbundenen Geräten.",
                  "Enabling sync merges the lists. After that, adding and removing catalogue films applies to all connected devices.",
                )}
            {sync &&
              t(
                " Änderungen gelten auch für deine Trackerr-Merkliste.",
                " Changes also apply to your Trackerr watchlist.",
              )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={primary}
              disabled={temporary || busy}
              onClick={() => act("sync")}
            >
              {enabled
                ? t("Abgleich stoppen", "Stop syncing")
                : t("Automatisch abgleichen", "Sync automatically")}
            </button>
            <button
              className={button}
              disabled={busy}
              onClick={() => act("logout")}
            >
              {t("Abmelden", "Sign out")}
            </button>
          </div>
          <div className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">{t("Vorlieben", "Preferences")}</h3>
            <p className="text-muted-foreground">
              {t(
                "Gespeicherte Gebiete mit Koordinaten und Radius, Kinos, Sprache, Format, Genres und Programmeinstellungen zusammenführen. Dein aktueller Standort wird nicht abgeglichen.",
                "Merge saved areas with coordinates and radius, cinemas, language, format, genres and programme settings. Your current location is not synced.",
              )}
            </p>
            <button
              className={button}
              disabled={busy || temporary}
              onClick={() => act("preferences")}
            >
              {syncingPreferences
                ? t(
                    "Vorlieben nicht mehr abgleichen",
                    "Stop syncing preferences",
                  )
                : t("Vorlieben abgleichen", "Sync preferences")}
            </button>
            {syncingPreferences && (
              <p role="status">
                {preferences === "failed"
                  ? t(
                      "Abgleich fehlgeschlagen. Wir versuchen es erneut.",
                      "Sync failed. We will try again.",
                    )
                  : preferences === "pending"
                    ? t("Vorlieben werden abgeglichen…", "Syncing preferences…")
                    : t("Vorlieben abgeglichen", "Preferences synced")}
              </p>
            )}
          </div>
          <div className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">
              {t("Gespeicherte Suchen", "Saved searches")}
            </h3>
            <p className="text-muted-foreground">
              {t(
                "Bis zu 10 Suchen zusammenführen. Löschen gilt auf allen verbundenen Geräten. Push und gelesene Treffer bleiben pro Browser getrennt.",
                "Merge up to 10 searches. Deletions apply to all connected devices. Push notifications and seen results stay separate for each browser.",
              )}
            </p>
            <button
              className={button}
              disabled={busy || temporary}
              onClick={() => act("searches")}
            >
              {syncingSearches
                ? t("Suchen nicht mehr abgleichen", "Stop syncing searches")
                : t("Suchen abgleichen", "Sync searches")}
            </button>
            {syncingSearches && (
              <p role="status">
                {searches === "full"
                  ? t(
                      "Zusammen sind es mehr als 10 Suchen. Entferne eine Suche unter Kino-Abos, um fortzufahren.",
                      "There are more than 10 searches combined. Remove a search under Cinema alerts to continue.",
                    )
                  : searches === "failed"
                    ? t(
                        "Abgleich fehlgeschlagen. Wir versuchen es erneut.",
                        "Sync failed. We will try again.",
                      )
                    : searches === "pending"
                      ? t("Suchen werden abgeglichen…", "Syncing searches…")
                      : t("Suchen abgeglichen", "Searches synced")}
              </p>
            )}
          </div>
          <div className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">{t("Kinoabende", "Movie nights")}</h3>
            <p className="text-muted-foreground">
              {t(
                "Neue Abstimmungen und Stimmen für diese Anmeldung automatisch verbinden. Bestehende kannst du einzeln hinzufügen. Beim Trennen bleiben sie im Konto.",
                "Automatically connect new polls and votes for this sign-in. You can add existing ones individually. They remain in your account when disconnected.",
              )}
            </p>
            <button
              className={button}
              disabled={busy}
              onClick={() => act("polls")}
            >
              {status.pollSync
                ? t("Kinoabende trennen", "Disconnect movie nights")
                : t("Kinoabende verbinden", "Connect movie nights")}
            </button>
          </div>
          <div className="border-t pt-3">
            <h3 className="font-semibold">
              {t("Kontowiederherstellung", "Account recovery")}
            </h3>
            {backup ? (
              <>
                <p className="my-2">
                  {t(
                    "Speichere diesen Einmalcode getrennt vom Passkey. Wer ihn kennt, kann dein Konto übernehmen. Er wird nur jetzt angezeigt.",
                    "Store this one-time code separately from your passkey. Anyone who knows it can take over your account. It is only shown now.",
                  )}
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
                  {t("Code gesichert und ausblenden", "Code saved — hide it")}
                </button>
              </>
            ) : (
              <>
                <p className="text-muted-foreground mt-1">
                  {status.hasRecovery
                    ? t(
                        "Ein Einmalcode ist aktiv. Ein neuer Code ersetzt ihn.",
                        "A one-time code is active. A new code will replace it.",
                      )
                    : t(
                        "Mit einem Einmalcode kannst du einen verlorenen Passkey ersetzen.",
                        "A one-time code lets you replace a lost passkey.",
                      )}
                </p>
                <button
                  className="text-primary min-h-10 font-semibold"
                  disabled={busy}
                  onClick={() => act("backup")}
                >
                  {status.hasRecovery
                    ? t(
                        "Neuen Einmalcode erstellen",
                        "Create a new one-time code",
                      )
                    : t("Einmalcode erstellen", "Create a one-time code")}
                </button>
              </>
            )}
          </div>
          <details className="text-muted-foreground text-xs">
            <summary className="cursor-pointer">
              {t("Konto verwalten", "Manage account")}
            </summary>
            <p className="my-2">
              {t(
                "Beim Abmelden und Löschen bleiben lokale Filme auf diesem Gerät. Zum Löschen brauchst du deinen Passkey.",
                "Local films remain on this device when you sign out or delete your account. Deleting requires your passkey.",
              )}
            </p>
            <button
              className="text-destructive min-h-10 font-semibold"
              disabled={busy}
              onClick={() => act("delete")}
            >
              {t("Konto löschen", "Delete account")}
            </button>
          </details>
        </>
      ) : (
        (status || authenticationRequired) && (
          <>
            {authenticationRequired && (
              <p role="status">
                {t(
                  "Deine Sitzung ist abgelaufen. Melde dich erneut an, um den Abgleich fortzusetzen. Ausstehende Änderungen bleiben gespeichert.",
                  "Your session expired. Sign in again to resume syncing. Your pending changes are kept.",
                )}
              </p>
            )}
            <p className="text-muted-foreground">
              {t(
                "Ohne Konto bleibt deine Liste hier. Mit einem Passkey kannst du sie auf anderen Geräten abgleichen. Ohne E-Mail oder Passwort.",
                "Without an account, your list stays here. Use a passkey to sync it across devices. No email or password needed.",
              )}
            </p>
            {supported ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={primary}
                    disabled={busy}
                    onClick={() => act("login")}
                  >
                    {t("Mit Passkey anmelden", "Sign in with a passkey")}
                  </button>
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => act("register")}
                  >
                    {t("Konto erstellen", "Create account")}
                  </button>
                </div>
                <details>
                  <summary className="text-primary cursor-pointer font-semibold">
                    {t("Passkey verloren?", "Lost your passkey?")}
                  </summary>
                  <p className="text-muted-foreground my-2">
                    {t(
                      "Mit deinem zuvor gesicherten Einmalcode ersetzt du den alten Passkey und meldest alle Geräte ab. Ohne Code oder Passkey ist keine Wiederherstellung möglich.",
                      "Use your previously saved one-time code to replace the old passkey and sign out all devices. Recovery is not possible without a code or passkey.",
                    )}
                  </p>
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act("recover");
                    }}
                  >
                    <label className="block">
                      {t("Einmalcode", "One-time code")}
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
                      {t("Neuen Passkey einrichten", "Set up a new passkey")}
                    </button>
                  </form>
                </details>
              </>
            ) : (
              <p>
                {t(
                  "Dieser Browser unterstützt keine Passkeys.",
                  "This browser does not support passkeys.",
                )}
              </p>
            )}
          </>
        )
      )}
      {temporary && (
        <p role="alert">
          {t(
            "Browserspeicher blockiert. Änderungen gelten nur für diesen Besuch.",
            "Browser storage blocked. Changes only last for this visit.",
          )}
        </p>
      )}
      {(message || busy) && (
        <p role="status">
          {busy ? t("Einen Moment…", "One moment…") : message}
        </p>
      )}
    </section>
  );
}
