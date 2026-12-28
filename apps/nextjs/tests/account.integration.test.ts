import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { expect, test } from "bun:test";

const url = process.env.ACCOUNT_TEST_DATABASE_URL;
test.skipIf(!url)(
  "account sync combines concurrent edits and rejects revoked sessions",
  async () => {
    if (
      !url ||
      url !== process.env.DATABASE_URL ||
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname) ||
      !new URL(url).pathname.startsWith("/reminder_test_")
    )
      throw new Error("Use a disposable local reminder_test_* database");
    const { db } = await import("@waslaeuftin/db/client");
    const { POST } = await import("@waslaeuftin/app/api/account/route");
    const origin = process.env.PASSKEY_ORIGIN!;
    const first = randomUUID(),
      second = randomUUID();
    const account = await db.cinemaAccount.create({
      data: {
        credentialId: randomUUID(),
        publicKey: new Uint8Array(),
        counter: 0,
        movieIds: [],
        sessions: {
          create: [first, second].map((token) => ({
            tokenHash: createHash("sha256").update(token).digest("hex"),
            expiresAt: new Date(Date.now() + 60000),
          })),
        },
      },
    });
    const request = (token: string, body: unknown) =>
      POST(
        new NextRequest(`${origin}/api/account`, {
          method: "POST",
          headers: {
            origin,
            "content-type": "application/json",
            cookie: `${origin.startsWith("https:") ? "__Host-" : ""}kino-session=${token}`,
          },
          body: JSON.stringify(body),
        }),
      );
    const sync = (token: string, add: number[] = [], remove: number[] = []) =>
      request(token, { action: "sync", accountId: account.id, add, remove });
    const slug = randomUUID();
    try {
      const [a, b] = await db.movie.createManyAndReturn({
        data: ["A", "B"].map((name) => ({
          name,
          canonicalKey: slug + name,
          normalizedTitle: slug,
        })),
      });
      if (!a || !b) throw new Error("Missing fixtures");
      const search = {
        id: randomUUID(),
        title: "Metropolis",
        cinemaIds: [7, 6],
        selectedTags: ["OV", "IMAX"],
        timeWindow: "18",
        frequency: "daily",
        seen: [123],
        pushUntil: 42,
      };
      const searches = (
        token: string,
        add: (typeof search)[] = [],
        remove: string[] = [],
      ) =>
        request(token, {
          action: "searches",
          accountId: account.id,
          add,
          remove,
        });
      const other = { ...search, id: randomUUID(), timeWindow: "21" };
      await Promise.all([searches(first, [search]), searches(second, [other])]);
      const merged = (await (
        await searches(second, [
          {
            ...search,
            id: randomUUID(),
            title: "METROPOLIS",
            cinemaIds: [6, 7],
            selectedTags: ["IMAX", "OV"],
          },
        ])
      ).json()) as (typeof search)[];
      expect(merged).toHaveLength(2);
      expect(merged.map((s) => s.id).sort()).toEqual(
        [search.id, other.id].sort(),
      );
      for (const field of ["frequency", "seen", "pushUntil"])
        expect(merged[0]).not.toHaveProperty(field);
      const more = Array.from({ length: 10 }, (_, i) => ({
        ...search,
        id: randomUUID(),
        title: String(i),
      }));
      expect((await searches(first, more, [search.id])).status).toBe(413);
      expect(await (await searches(second)).json()).toEqual(merged);
      expect(
        (await searches(first, more.slice(0, 9), [search.id])).status,
      ).toBe(200);
      expect(await (await searches(second)).json()).toHaveLength(10);
      const prefs = (token: string, values: Record<string, string>) =>
        request(token, {
          action: "preferences",
          accountId: account.id,
          change: {
            initial: false,
            values,
            ...Object.fromEntries(
              ["areas", "cinemas", "genres"].map((key) => [
                key,
                { set: [], remove: [] },
              ]),
            ),
          },
        });
      await Promise.all([
        prefs(first, { language: "en" }),
        prefs(second, { format: "IMAX" }),
      ]);
      expect(await (await prefs(second, {})).json()).toMatchObject({
        values: { language: "en", format: "IMAX" },
      });
      expect(
        (
          await request(first, {
            action: "polls",
            accountId: randomUUID(),
            enabled: true,
          })
        ).status,
      ).toBe(401);
      await request(first, {
        action: "polls",
        accountId: account.id,
        enabled: true,
      });
      expect(
        await (await request(first, { action: "status" })).json(),
      ).toMatchObject({ pollSync: true });
      expect(
        await (await request(second, { action: "status" })).json(),
      ).toMatchObject({ pollSync: false });
      const responses = await Promise.all([
        sync(first, [a.id]),
        sync(second, [b.id]),
      ]);
      expect(responses.map((r) => r.status)).toEqual([200, 200]);
      const snapshot = (await (await sync(first)).json()) as {
        movies: { movieId: number }[];
      };
      expect(snapshot.movies.map((m) => m.movieId).sort()).toEqual(
        [a.id, b.id].sort(),
      );
      expect((await sync(first, [a.id], [a.id])).status).toBe(400);
      await db.movie.delete({ where: { id: a.id } });
      await sync(second, [b.id]);
      expect(await (await sync(first)).json()).toMatchObject({
        unavailable: [a.id],
      });
      expect((await sync(first, [], [a.id])).status).toBe(200);
      await request(first, { action: "logout" });
      expect((await searches(first, [], [other.id])).status).toBe(401);
      expect((await prefs(first, { language: "de" })).status).toBe(401);
      expect((await sync(first, [a.id])).status).toBe(401);
      expect(await (await sync(second)).json()).toMatchObject({
        movies: [{ movieId: b.id }],
        unavailable: [],
      });
    } finally {
      await db.cinemaAccount.delete({ where: { id: account.id } });
      await db.movie.deleteMany({ where: { normalizedTitle: slug } });
    }
  },
);
