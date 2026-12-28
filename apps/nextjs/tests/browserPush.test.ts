import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { syncAlerts, syncPushLanguage } from "@waslaeuftin/helpers/browserPush";
import { PUSH_RETENTION_MS } from "@waslaeuftin/helpers/savedSearch";

const originals = new Map(
  ["navigator", "document", "Notification", "fetch"].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]),
);
const requestPermission = mock(() => Promise.resolve("granted"));
const subscription = { endpoint: "test-endpoint" };
const subscribe = mock(() => Promise.resolve(subscription));
const worker = {
  active: {},
  pushManager: { getSubscription: async () => subscription, subscribe },
};
const register = mock(() => Promise.resolve(worker));
const fetchPush = mock((_url: string, _init: RequestInit) =>
  Promise.resolve(new Response(null)),
);
const documentMock = { cookie: "language=en", documentElement: { lang: "de" } };
const search = {
  id: crypto.randomUUID(),
  cinemaIds: [1],
  selectedTags: [],
  timeWindow: "all" as const,
  title: "private title",
  frequency: "instant" as const,
};

beforeEach(() => {
  for (const fn of [requestPermission, subscribe, register, fetchPush])
    fn.mockClear();
  documentMock.cookie = "language=en";
  for (const [key, value] of Object.entries({
    navigator: {
      serviceWorker: { register, getRegistration: async () => worker },
    },
    document: documentMock,
    Notification: { permission: "default", requestPermission },
    fetch: fetchPush,
  }))
    Object.defineProperty(globalThis, key, { configurable: true, value });
});
afterEach(() => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
const body = () =>
  JSON.parse(String(fetchPush.mock.calls[0]?.[1].body)) as Record<
    string,
    unknown
  >;

test("enabling includes this browser's chosen English UI language", async () => {
  await syncAlerts([search], "key", true);
  expect(requestPermission).toHaveBeenCalledTimes(1);
  expect(body()).toMatchObject({ language: "en", searches: [search] });
  expect(fetchPush.mock.calls[0]?.[1].method).toBe("PUT");
});

test("successful replacement renews only active searches and preserves browser-only fields", async () => {
  const active = { ...search, cinemas: ["Cinema"], seen: [12], pushUntil: 1 };
  const off = { ...active, id: crypto.randomUUID(), frequency: "off" as const };
  const before = Date.now();
  const updated = await syncAlerts([active, off], null, false);
  expect(updated[0]?.pushUntil).toBeGreaterThanOrEqual(
    before + PUSH_RETENTION_MS,
  );
  expect(updated[0]?.pushUntil).toBeLessThanOrEqual(
    Date.now() + PUSH_RETENTION_MS,
  );
  expect({ ...updated[0], pushUntil: 1 }).toEqual(active);
  expect(updated[1]).toEqual(off);
  expect(active.pushUntil).toBe(1);
  expect(body().searches).toEqual([search]);
});

test("without a service worker there is no local expiry renewal", async () => {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {},
  });
  const searches = [{ ...search, pushUntil: 1 }];
  expect(await syncAlerts(searches, null, false)).toBe(searches);
  expect(fetchPush).not.toHaveBeenCalled();
});

test("failed replacement never renews local expiry", async () => {
  fetchPush.mockImplementationOnce(
    async () => new Response(null, { status: 503 }),
  );
  const searches = [{ ...search, pushUntil: 1 }];
  await expect(syncAlerts(searches, null, false)).rejects.toThrow(
    "Push update failed",
  );
  expect(searches[0]?.pushUntil).toBe(1);
});

test("language-only refresh never prompts, subscribes, registers, or replaces searches", async () => {
  await syncPushLanguage();
  expect(fetchPush.mock.calls[0]?.[1].method).toBe("PATCH");
  expect(body()).toEqual({
    subscription: { endpoint: "test-endpoint" },
    language: "en",
  });
  expect(requestPermission).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
  documentMock.cookie = "language=de";
  fetchPush.mockClear();
  await syncPushLanguage();
  expect(body().language).toBe("de");
  expect(requestPermission).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
});
