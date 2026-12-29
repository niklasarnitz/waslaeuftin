"use client";

import { createContext, useEffect, useState } from "react";

import {
  applyPreferences,
  clearPreferenceSync,
  readPreferenceChange,
} from "@waslaeuftin/hooks/accountPreferences";
import {
  applySearches,
  connectSearches,
  searchAccount,
  searchChange,
  searchStorageKey,
} from "@waslaeuftin/hooks/useSavedSearches";
import {
  applyAccountMovies,
  readWatchlist,
  setAccountSync,
} from "@waslaeuftin/hooks/useWatchlist";

export async function accountRequest<T>(body: unknown) {
  const response = await fetch("/api/account", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as T;
}

type State = "pending" | "synced" | "failed" | "full";
const preferenceKey = "kino:preference-account";
const sessionKey = "kino:account-session";
const sessionEvent = "account-session";
function readSession() {
  try {
    return localStorage.getItem(sessionKey);
  } catch {
    return null;
  }
}
function reconcileConnections(accountId: string | null) {
  if (preferenceAccount() !== accountId) connectPreferences(null);
  if (searchAccount() !== accountId) connectSearches(null);
  if (readWatchlist().account?.connectionId !== accountId) setAccountSync(null);
}
/** Announce only an account the server confirmed or an explicit sign-out. A 401
 * or a status without an account may be an expired session with edits to keep. */
export function accountSessionChanged(accountId: string | null) {
  reconcileConnections(accountId);
  const session = JSON.stringify({ accountId, revision: crypto.randomUUID() });
  try {
    localStorage.setItem(sessionKey, session);
  } catch {
    // This tab can still resume when storage is unavailable.
  }
  window.dispatchEvent(new CustomEvent(sessionEvent, { detail: session }));
  for (const event of ["account-edit", "preference-edit", "search-edit"])
    window.dispatchEvent(new Event(event));
}
/** Checks which account the session cookie belongs to. A sign-in can succeed
 * although its response is lost, so paused sync resumes for that account and
 * queues of another one are dropped; their 401 is what paused them. Returns
 * nothing if the session changed meanwhile, as the answer may be outdated. */
export async function checkAccountStatus<
  T extends { accountId: string | null },
>(paused: boolean) {
  const session = readSession();
  const status = await accountRequest<T>({ action: "status" });
  if (session !== readSession()) return undefined;
  if (paused && status.accountId) accountSessionChanged(status.accountId);
  return status;
}
/** Whether signing out would drop edits the account has not received. */
export function hasPendingChanges() {
  const movies = readWatchlist().account;
  const searches = searchAccount() ? searchChange()?.body : undefined;
  const preferenceId = preferenceAccount();
  const preferences = preferenceId ? readPreferenceChange(preferenceId) : null;
  return (
    [movies, searches].some((q) => !!q && q.add.length + q.remove.length > 0) ||
    (!!preferences &&
      ([preferences.areas, preferences.cinemas, preferences.genres].some(
        (edits) => edits.set.length + edits.remove.length > 0,
      ) ||
        Object.keys(preferences.values).length > 0))
  );
}
export function preferenceAccount() {
  try {
    return localStorage.getItem(preferenceKey);
  } catch {
    return null;
  }
}
export function connectPreferences(id: string | null) {
  if (id === preferenceAccount()) return;
  localStorage.removeItem(preferenceKey);
  clearPreferenceSync();
  if (id) localStorage.setItem(preferenceKey, id);
  window.dispatchEvent(new Event("preference-edit"));
}
export const AccountSyncContext = createContext<{
  state: State;
  preferences: State;
  preferenceId: string | null;
  searches: State;
  searchId: string | null;
  authenticationRequired: boolean;
  sessionRevision: string | null;
}>({
  state: "pending",
  preferences: "pending",
  preferenceId: null,
  searches: "pending",
  searchId: null,
  authenticationRequired: false,
  sessionRevision: null,
});

export function AccountSyncProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [state, setState] = useState<State>("pending");
  const [preferences, setPreferences] = useState<State>("pending");
  const [preferenceId, setPreferenceId] = useState<string | null>(null);
  const [searches, setSearches] = useState<State>("pending");
  const [searchId, setSearchId] = useState<string | null>(null);
  const [authenticationRequired, setAuthenticationRequired] = useState(false);
  const [sessionRevision, setSessionRevision] = useState<string | null>(null);
  useEffect(() => {
    let disposed = false;
    let paused = false;
    let storedSession = readSession();
    let session = storedSession;
    const currentSession = () => {
      const stored = readSession();
      return stored !== storedSession ? stored : session;
    };
    const schedule = (
      event: string,
      enabled: () => boolean,
      report: (state: State) => void,
      run: () => Promise<void>,
    ) => {
      let running = false;
      let pending = false;
      const update = async () => {
        if (disposed || paused || !enabled() || document.hidden) return;
        if (running) {
          pending = true;
          return;
        }
        running = true;
        report("pending");
        let revision = currentSession();
        try {
          do {
            pending = false;
            revision = currentSession();
            const attempt = async () => {
              if (!disposed && !paused && revision === currentSession())
                await run();
            };
            if (navigator.locks) await navigator.locks.request(event, attempt);
            else await attempt();
          } while (pending && !disposed && !paused);
          if (!disposed && !paused && revision === currentSession())
            report("synced");
        } catch (error) {
          if (!disposed && revision === currentSession()) {
            if (error instanceof Error && error.message === "401") {
              paused = true;
              setAuthenticationRequired(true);
            }
            report(
              event === "search-edit" &&
                error instanceof Error &&
                error.message === "413"
                ? "full"
                : "failed",
            );
          }
        } finally {
          running = false;
          if (pending && !disposed && !paused) void update();
        }
      };
      const trigger = () => void update();
      trigger();
      const timer = setInterval(trigger, 60000);
      window.addEventListener(event, trigger);
      window.addEventListener("online", trigger);
      document.addEventListener("visibilitychange", trigger);
      return () => {
        clearInterval(timer);
        window.removeEventListener(event, trigger);
        window.removeEventListener("online", trigger);
        document.removeEventListener("visibilitychange", trigger);
      };
    };
    const stopPreferences = schedule(
      "preference-edit",
      () => {
        const id = preferenceAccount();
        setPreferenceId(id);
        return !!id;
      },
      setPreferences,
      async () => {
        const accountId = preferenceAccount();
        if (disposed || !accountId) return;
        const change = readPreferenceChange(accountId);
        const revision = currentSession();
        // Authentication can expire. Keep the connection and baseline so
        // removals and edits can be retried after signing back in.
        const remote = await accountRequest<unknown>({
          action: "preferences",
          accountId,
          change,
        });
        if (
          !disposed &&
          revision === currentSession() &&
          preferenceAccount() === accountId
        )
          applyPreferences(accountId, change, remote);
      },
    );
    const stopSearches = schedule(
      "search-edit",
      () => {
        const id = searchAccount();
        setSearchId(id);
        return !!id;
      },
      setSearches,
      async () => {
        const change = searchChange();
        if (disposed || !change) return;
        const revision = currentSession();
        const response = await accountRequest<unknown>(change.body);
        if (!disposed && revision === currentSession())
          await applySearches(change.raw, response);
      },
    );
    const resume = (raw: string | null) => {
      if (!raw || raw === session) return;
      let accountId: string | null;
      try {
        const data: unknown = JSON.parse(raw);
        if (
          !data ||
          typeof data !== "object" ||
          !("accountId" in data) ||
          !(data.accountId === null || typeof data.accountId === "string")
        )
          return;
        accountId = data.accountId;
      } catch {
        return;
      }
      session = raw;
      storedSession = readSession();
      reconcileConnections(accountId);
      paused = false;
      setAuthenticationRequired(false);
      setSessionRevision(raw);
    };
    const onSession = (event: Event) =>
      resume((event as CustomEvent<string>).detail);
    const onStorage = (e: StorageEvent) => {
      if (e.key === sessionKey) {
        resume(readSession());
        for (const event of ["account-edit", "preference-edit", "search-edit"])
          window.dispatchEvent(new Event(event));
      }
      if (e.key === searchStorageKey || !e.key) setSearchId(searchAccount());
      if (e.key === preferenceKey) setPreferenceId(preferenceAccount());
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(sessionEvent, onSession);
    const run = async () => {
      const before = readWatchlist();
      const queue = before.account;
      if (!queue || disposed) return;
      if (before.temporary) throw new Error("Storage unavailable");
      const revision = currentSession();
      const { movies, unavailable } = await accountRequest<{
        movies: unknown;
        unavailable: number[];
      }>({
        action: "sync",
        accountId: queue.connectionId,
        add: queue.add,
        remove: queue.remove,
      });
      if (disposed || revision !== currentSession()) return;
      applyAccountMovies(before, movies, unavailable);
    };
    const stopMovies = schedule(
      "account-edit",
      () => !!readWatchlist().account,
      setState,
      run,
    );
    return () => {
      disposed = true;
      stopMovies();
      stopPreferences();
      stopSearches();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(sessionEvent, onSession);
    };
  }, []);
  return (
    <AccountSyncContext.Provider
      value={{
        state,
        preferences,
        preferenceId,
        searches,
        searchId,
        authenticationRequired,
        sessionRevision,
      }}
    >
      {children}
    </AccountSyncContext.Provider>
  );
}
