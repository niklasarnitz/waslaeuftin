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
  isSavedMovie,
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
function preferenceAccount() {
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
}>({
  state: "pending",
  preferences: "pending",
  preferenceId: null,
  searches: "pending",
  searchId: null,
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
  useEffect(() => {
    let disposed = false;
    const schedule = (
      event: string,
      enabled: () => boolean,
      report: (state: State) => void,
      run: () => Promise<void>,
    ) => {
      let running = false;
      let pending = false;
      const update = async () => {
        if (disposed || !enabled() || document.hidden) return;
        if (running) {
          pending = true;
          return;
        }
        running = true;
        report("pending");
        try {
          do {
            pending = false;
            if (navigator.locks) await navigator.locks.request(event, run);
            else await run();
          } while (pending && !disposed);
          if (!disposed) report("synced");
        } catch (error) {
          if (!disposed)
            report(
              event === "search-edit" &&
                error instanceof Error &&
                error.message === "413"
                ? "full"
                : "failed",
            );
        } finally {
          running = false;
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
        try {
          const remote = await accountRequest<unknown>({
            action: "preferences",
            accountId,
            change,
          });
          if (!disposed && preferenceAccount() === accountId)
            applyPreferences(accountId, change, remote);
        } catch (error) {
          if (
            !disposed &&
            error instanceof Error &&
            error.message === "401" &&
            preferenceAccount() === accountId
          )
            connectPreferences(null);
          throw error;
        }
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
        try {
          const response = await accountRequest<unknown>(change.body);
          if (!disposed) await applySearches(change.raw, response);
        } catch (error) {
          if (
            !disposed &&
            error instanceof Error &&
            error.message === "401" &&
            searchAccount() === change.body.accountId
          )
            connectSearches(null);
          throw error;
        }
      },
    );
    const onStorage = (e: StorageEvent) => {
      if (e.key === searchStorageKey || !e.key) setSearchId(searchAccount());
      if (e.key === preferenceKey) setPreferenceId(preferenceAccount());
    };
    window.addEventListener("storage", onStorage);
    const run = async () => {
      const before = readWatchlist();
      const queue = before.account;
      if (!queue || disposed) return;
      if (before.temporary) throw new Error("Storage unavailable");
      const { movies, unavailable } = await accountRequest<{
        movies: unknown;
        unavailable: number[];
      }>({
        action: "sync",
        accountId: queue.connectionId,
        add: queue.add,
        remove: queue.remove,
      }).catch((error: unknown) => {
        if (
          error instanceof Error &&
          error.message === "401" &&
          !disposed &&
          readWatchlist().account?.connectionId === queue.connectionId
        ) {
          setAccountSync(null);
        }
        throw error;
      });
      if (disposed) return;
      if (!Array.isArray(movies) || !movies.every(isSavedMovie))
        throw new Error("Missing watchlist");
      if (readWatchlist() !== before) {
        window.dispatchEvent(new Event("account-edit"));
        return;
      }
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
    };
  }, []);
  return (
    <AccountSyncContext.Provider
      value={{ state, preferences, preferenceId, searches, searchId }}
    >
      {children}
    </AccountSyncContext.Provider>
  );
}
