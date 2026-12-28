import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, expect, mock, test } from "bun:test";
import { generateVAPIDKeys } from "web-push";

import type { Search } from "@waslaeuftin/helpers/savedSearch";

const subscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/removal-test",
  keys: {
    p256dh: generateVAPIDKeys().publicKey,
    auth: randomBytes(16).toString("base64url"),
  },
};
const state = () => ({
  search: {
    id: crypto.randomUUID(),
    cinemaIds: [1],
    selectedTags: [],
    timeWindow: "all",
    title: "",
    frequency: "instant",
  } satisfies Search,
  seen: [1, 2],
  period: null,
});
const initial = () => ({
  ...subscription.keys,
  version: 4,
  searches: { states: [state(), state()], delivered: [3], language: "en" },
});
let row: ReturnType<typeof initial> | null;
const findUnique = mock(() => Promise.resolve(row));
const updateMany = mock(
  ({
    where,
    data,
  }: {
    where: { version: number };
    data: { searches: NonNullable<typeof row>["searches"] };
  }) => {
    if (!row || row.version !== where.version)
      return Promise.resolve({ count: 0 });
    row = { ...row, searches: data.searches, version: row.version + 1 };
    return Promise.resolve({ count: 1 });
  },
);
const deleteMany = mock(({ where }: { where: { version?: number } }) => {
  if (!row || row.version !== where.version)
    return Promise.resolve({ count: 0 });
  row = null;
  return Promise.resolve({ count: 1 });
});
const createMany = mock(() => {
  throw new Error("Removal must never create subscriptions");
});
await mock.module("@waslaeuftin/db/client", () => ({
  db: {
    kinoAbo: { findUnique, updateMany, deleteMany, createMany },
  },
}));
// Missing VAPID configuration: no real DB client or push transport is imported.
const env: Record<string, string> = {};
await mock.module("@waslaeuftin/env", () => ({ env }));
const route = await import("@waslaeuftin/app/api/kino-abo/route");
const call = (searchIds: unknown, extra = {}, headers = {}) =>
  route.DELETE(
    new NextRequest("https://waslaeuft.in/api/kino-abo", {
      method: "DELETE",
      headers: { "x-kino-abo": "1", ...headers },
      body: JSON.stringify({ subscription, searchIds, ...extra }),
    }),
  );
beforeEach(() => {
  row = initial();
  for (const fn of [findUnique, updateMany, deleteMany, createMany])
    fn.mockClear();
});

test("disabled VAPID allows partial removal and preserves all unrelated history", async () => {
  const before = structuredClone(row!);
  const response = await call([before.searches.states[0]!.search.id]);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, empty: false });
  expect(row).toEqual({
    ...before,
    version: 5,
    searches: {
      ...before.searches,
      states: before.searches.states.slice(1),
    },
  });
  expect(deleteMany).not.toHaveBeenCalled();
  expect(createMany).not.toHaveBeenCalled();
  expect(updateMany.mock.calls[0]?.[0]).toMatchObject({
    where: { version: 4 },
  });
});

test("disabled PUT cannot add, change, or erase searches", async () => {
  const before = structuredClone(row);
  for (const searches of [[], [state().search]]) {
    const response = await route.PUT(
      new NextRequest("https://waslaeuft.in/api/kino-abo", {
        method: "PUT",
        headers: { "x-kino-abo": "1" },
        body: JSON.stringify({ subscription, searches }),
      }),
    );
    expect(response.status).toBe(503);
  }
  expect(row).toEqual(before);
  expect(findUnique).not.toHaveBeenCalled();
});

test("unknown IDs and empty removal lists cannot erase unrelated alerts or create new ones", async () => {
  const before = structuredClone(row);
  for (const ids of [[], [crypto.randomUUID()]]) {
    expect((await call(ids)).status).toBe(200);
    expect(row).toEqual(before);
  }
  row = null;
  expect(await (await call([crypto.randomUUID()])).json()).toEqual({
    ok: true,
    empty: true,
  });
  expect(createMany).not.toHaveBeenCalled();
  expect(updateMany).not.toHaveBeenCalled();
  expect(deleteMany).not.toHaveBeenCalled();
});

test("last removal deletes only the version that was read", async () => {
  const response = await call(
    row!.searches.states.map(({ search }) => search.id),
  );
  expect(await response.json()).toEqual({ ok: true, empty: true });
  expect(row).toBeNull();
  expect(deleteMany.mock.calls[0]?.[0]).toMatchObject({
    where: { version: 4 },
  });
});

test("secrets, origin, and IDs are validated while VAPID is disabled", async () => {
  const before = structuredClone(row);
  const ids = [row!.searches.states[0]!.search.id];
  expect(
    (
      await call(ids, {
        subscription: {
          ...subscription,
          keys: {
            ...subscription.keys,
            auth: randomBytes(16).toString("base64url"),
          },
        },
      })
    ).status,
  ).toBe(403);
  expect((await call(ids, {}, { "sec-fetch-site": "cross-site" })).status).toBe(
    403,
  );
  expect((await call(["invalid"])).status).toBe(400);
  expect(row).toEqual(before);
  expect(updateMany).not.toHaveBeenCalled();
  expect(deleteMany).not.toHaveBeenCalled();
});

test("a concurrent added alert survives a retried removal", async () => {
  const added = state();
  const removed = row!.searches.states[0]!.search.id;
  updateMany.mockImplementationOnce(() => {
    row = {
      ...row!,
      version: 5,
      searches: { ...row!.searches, states: [...row!.searches.states, added] },
    };
    return Promise.resolve({ count: 0 });
  });
  expect((await call([removed])).status).toBe(200);
  expect(row!.searches.states.map(({ search }) => search.id)).not.toContain(
    removed,
  );
  expect(row!.searches.states).toContainEqual(added);
  expect(updateMany).toHaveBeenCalledTimes(2);
});

test("disabled background jobs still allow removals but block additions with configured VAPID", async () => {
  const enabled = process.env.BACKGROUND_JOBS_ENABLED;
  Object.assign(env, {
    WEB_PUSH_PUBLIC_KEY: "configured",
    WEB_PUSH_PRIVATE_KEY: "configured",
    WEB_PUSH_SUBJECT: "mailto:test@example.com",
  });
  process.env.BACKGROUND_JOBS_ENABLED = "false";
  try {
    expect(
      (
        await route.PUT(
          new NextRequest("https://waslaeuft.in/api/kino-abo", {
            method: "PUT",
            headers: { "x-kino-abo": "1" },
            body: JSON.stringify({ subscription, searches: [state().search] }),
          }),
        )
      ).status,
    ).toBe(503);
    expect((await call([row!.searches.states[0]!.search.id])).status).toBe(200);
    expect(row!.searches.states).toHaveLength(1);
    expect(createMany).not.toHaveBeenCalled();
  } finally {
    for (const key of Object.keys(env)) delete env[key];
    if (enabled === undefined) delete process.env.BACKGROUND_JOBS_ENABLED;
    else process.env.BACKGROUND_JOBS_ENABLED = enabled;
  }
});

test("exhausted concurrent writes return conflict without deleting the subscription", async () => {
  const before = structuredClone(row);
  for (let i = 0; i < 3; i++)
    updateMany.mockImplementationOnce(async () => ({ count: 0 }));
  expect((await call([row!.searches.states[0]!.search.id])).status).toBe(409);
  expect(row).toEqual(before);
  expect(deleteMany).not.toHaveBeenCalled();
});
