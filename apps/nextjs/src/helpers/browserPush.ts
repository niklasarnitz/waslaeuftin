"use client";

import type { Search } from "@waslaeuftin/helpers/savedSearch";
import {
  PUSH_RETENTION_MS,
  searchSchema,
} from "@waslaeuftin/helpers/savedSearch";

const headers = { "Content-Type": "application/json", "x-kino-abo": "1" };

function language(): "en" | "de" {
  const preference = document.cookie.match(
    /(?:^|;\s*)language=(en|de)(?:;|$)/,
  )?.[1];
  return preference === "en" ||
    (!preference && document.documentElement.lang.startsWith("en"))
    ? "en"
    : "de";
}

/** Updates only an existing subscription; never registers or prompts. */
export async function syncPushLanguage() {
  if (!("serviceWorker" in navigator)) return;
  const worker =
    await navigator.serviceWorker.getRegistration("/kino-abo/sw.js");
  const subscription = await worker?.pushManager.getSubscription();
  if (!subscription) return;
  const response = await fetch("/api/kino-abo", {
    method: "PATCH",
    headers,
    body: JSON.stringify({ subscription, language: language() }),
  });
  if (!response.ok) throw new Error("Push update failed");
}

export async function syncAlerts<T extends Search>(
  searches: T[],
  publicKey: string | null,
  enabling: boolean,
  removeIds: string[] = [],
) {
  if (!enabling) {
    const searchIds = [...new Set(removeIds)];
    if (!searchIds.length || !("serviceWorker" in navigator)) return searches;
    const worker =
      await navigator.serviceWorker.getRegistration("/kino-abo/sw.js");
    const subscription = await worker?.pushManager.getSubscription();
    if (!subscription) return searches;
    const response = await fetch("/api/kino-abo", {
      method: "DELETE",
      headers,
      body: JSON.stringify({ subscription, searchIds }),
    });
    if (!response.ok) throw new Error("Push update failed");
    const { empty } = (await response.json()) as { empty?: boolean };
    if (empty) await subscription.unsubscribe();
    // Removal never renews the remaining searches' retention period.
    return searches;
  }
  if (!publicKey) throw new Error("Push unavailable");
  const active = searches
    .filter((s) => s.frequency !== "off")
    .map((s) => searchSchema.parse(s));
  if (!active.length) return searches;
  if (
    Notification.permission !== "granted" &&
    (await Notification.requestPermission()) !== "granted"
  )
    throw new Error("Permission denied");
  const worker = await navigator.serviceWorker.register("/kino-abo/sw.js");
  // The push-only worker's scope excludes the page: .ready never resolves here.
  const installing = worker.installing ?? worker.waiting;
  if (!worker.active && installing) {
    await new Promise<void>((resolve, reject) => {
      installing.addEventListener("statechange", () => {
        if (installing.state === "activated") resolve();
        if (installing.state === "redundant")
          reject(new Error("Worker unavailable"));
      });
    });
  }
  let subscription = await worker.pushManager.getSubscription();
  if (!subscription) {
    subscription = await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
  }
  const response = await fetch("/api/kino-abo", {
    method: "PUT",
    headers,
    body: JSON.stringify({
      subscription,
      searches: active,
      language: language(),
    }),
  });
  if (response.status === 422) throw new Error("too-broad");
  if (!response.ok) throw new Error("Push update failed");
  const pushUntil = Date.now() + PUSH_RETENTION_MS;
  return searches.map((s) => (s.frequency === "off" ? s : { ...s, pushUntil }));
}
