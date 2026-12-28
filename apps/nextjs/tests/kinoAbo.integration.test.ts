import { randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { generateVAPIDKeys } from "web-push";

import type { Search } from "@waslaeuftin/helpers/kinoAbo";
import type {
  KinoAboSender,
  PushOutcome,
} from "@waslaeuftin/helpers/notifications/kinoAboDelivery";
import {
  isPushEndpoint,
  replaceKinoAbo,
  runKinoAbos,
  subscriptionSchema,
} from "@waslaeuftin/helpers/notifications/kinoAboDelivery";

test("only HTTPS browser push services are reachable", () => {
  for (const url of [
    "https://fcm.googleapis.com/fcm/send/a:b",
    "https://updates.push.services.mozilla.com/wpush/v2/a",
    "https://web.push.apple.com/a",
    "https://wns2-par02p.notify.windows.com/w/?token=a%2fb",
  ])
    expect(isPushEndpoint(url)).toBe(true);
  for (const url of [
    "http://fcm.googleapis.com/a",
    "https://fcm.googleapis.com:8443/a",
    "https://user@fcm.googleapis.com/a",
    "https://fcm.googleapis.com.evil.example/a",
    "https://fcm.googleapis.com@evil.example/a",
    "https://evilpush.apple.com/a",
    "https://notify.windows.com.evil.example/a",
    "https://127.0.0.1/a",
    "https://localhost/a",
    "nonsense",
  ])
    expect(isPushEndpoint(url)).toBe(false);
});

// Point this at a migrated, disposable local database named reminder_test_*.
const url = process.env.KINO_ABO_TEST_DATABASE_URL;
describe.skipIf(!url)("saved search push on PostgreSQL (fake sender)", () => {
  let db: (typeof import("@waslaeuftin/db/client"))["db"];
  let searchMatches: (typeof import("@waslaeuftin/helpers/kinoAbo"))["searchMatches"];
  let route: typeof import("@waslaeuftin/app/api/kino-abo/route");
  let pushFailure: (typeof import("@waslaeuftin/helpers/notifications/webPushSender"))["pushFailure"];
  let cityId: number;
  let cinemaId: number;
  let movieId: number;
  const slug = randomUUID();
  const vapid = generateVAPIDKeys();
  const env: Record<string, string | undefined> = {};

  // 2027-01-04 is a Monday; Berlin is at UTC+1.
  const at = (day: number, hour: number, minute = 0) =>
    new Date(Date.UTC(2027, 0, day, hour - 1, minute));
  const browser = () =>
    subscriptionSchema.parse({
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
      expirationTime: null,
      keys: {
        p256dh: generateVAPIDKeys().publicKey,
        auth: randomBytes(16).toString("base64url"),
      },
    });
  const search = (
    frequency: Search["frequency"],
    extra: Partial<Search> = {},
  ): Search => ({
    id: randomUUID(),
    cinemaIds: [cinemaId],
    selectedTags: [],
    timeWindow: "all",
    title: "",
    frequency,
    ...extra,
  });
  const addShowing = async (dateTime: Date) =>
    (
      await db.showing.create({
        data: {
          cinemaId,
          movieId,
          dateTime,
          rawMovieName: "Geheimer Film",
          providerSessionId: randomUUID(),
        },
      })
    ).id;
  const save = (
    subscription: ReturnType<typeof browser>,
    searches: Search[],
    now: Date,
  ) => replaceKinoAbo(db, subscription, searches, searchMatches, now);
  const run = async (now: Date, outcome: PushOutcome = "sent") => {
    const messages: Parameters<KinoAboSender>[1][] = [];
    const { errors } = await runKinoAbos(
      db,
      (_, message) => {
        messages.push(message);
        return Promise.resolve(outcome);
      },
      searchMatches,
      now,
    );
    expect(errors).toBe(0);
    return messages.map(({ body }) => body);
  };
  const oneNew = "Eine neue Vorstellung passt zu deinen Kino-Abos.";

  beforeAll(async () => {
    if (
      !url ||
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname) ||
      !new URL(url).pathname.startsWith("/reminder_test_")
    )
      throw new Error("Use a disposable local reminder_test_* database");
    process.env.DATABASE_URL = url;
    delete process.env.BACKGROUND_JOBS_ENABLED;
    await mock.module("@waslaeuftin/env", () => ({ env }));
    ({ db } = await import("@waslaeuftin/db/client"));
    ({ searchMatches } = await import("@waslaeuftin/helpers/kinoAbo"));
    ({ pushFailure } =
      await import("@waslaeuftin/helpers/notifications/webPushSender"));
    route = await import("@waslaeuftin/app/api/kino-abo/route");
    ({ id: cityId } = await db.city.create({
      data: { name: slug, slug, country: "GERMANY" },
    }));
    ({ id: cinemaId } = await db.cinema.create({
      data: { name: slug, slug, cityId, country: "GERMANY" },
    }));
    ({ id: movieId } = await db.movie.create({
      data: { name: "Film", normalizedTitle: slug, canonicalKey: slug },
    }));
  });
  beforeEach(async () => {
    await db.kinoAbo.deleteMany();
    await db.showing.deleteMany({ where: { cinemaId } });
  });
  afterAll(async () => {
    if (!cityId) return;
    await db.kinoAbo.deleteMany();
    await db.showing.deleteMany({ where: { cinemaId } });
    await db.movie.deleteMany({ where: { canonicalKey: slug } });
    await db.cinema.deleteMany({ where: { cityId } });
    await db.city.delete({ where: { id: cityId } });
    await db.$disconnect();
  });

  test("UK searches and discovery include the final local hour and exclude midnight", async () => {
    const { discoveryProgramme } =
      await import("@waslaeuftin/api/internal/discovery");
    const uk = await db.cinema.create({
      data: {
        name: `${slug}-uk`,
        slug: `${slug}-uk`,
        cityId,
        country: "UNITED_KINGDOM",
      },
    });
    const now = new Date("2027-01-04T12:00Z");
    const last = new Date("2027-01-10T23:30Z");
    const cinemaIds = [cinemaId, uk.id];
    try {
      await addShowing(last);
      await db.showing.createMany({
        data: [last, new Date("2027-01-11T00:00Z")].map((dateTime, i) => ({
          cinemaId: uk.id,
          movieId,
          dateTime,
          rawMovieName: i ? "After midnight" : "Secret Preview",
          providerSessionId: randomUUID(),
        })),
      });
      for (const title of ["secret preview", "Film", ""]) {
        const matches = await searchMatches(
          search("off", { cinemaIds, title }),
          now,
        );
        expect(matches.map((s) => [s.name, s.dateTime])).toEqual([
          ["Secret Preview", last],
        ]);
      }
      const films = await discoveryProgramme(db, cinemaIds, now);
      expect(films[0]?.slots[0]).toMatchObject({ title: "Secret Preview" });
      expect(
        films.flatMap((film) =>
          film.slots.map((s) => [s.cinemaId, s.dateTime]),
        ),
      ).toEqual([[uk.id, last]]);
    } finally {
      await db.showing.deleteMany({ where: { cinemaId: uk.id } });
      await db.cinema.delete({ where: { id: uk.id } });
    }
  });

  test("the API publishes only the key and binds changes to the browser's secrets", async () => {
    const call = (
      method: "PUT" | "PATCH" | "DELETE",
      body: unknown,
      headers = {},
    ) =>
      route[method](
        new NextRequest("https://waslaeuft.in/api/kino-abo", {
          method,
          headers: { "x-kino-abo": "1", ...headers },
          body: JSON.stringify(body),
        }),
      );
    const subscription = browser();
    const body = { subscription, searches: [search("instant")] };
    expect(await route.GET().json()).toEqual({ publicKey: null });
    expect((await call("PUT", body)).status).toBe(503);
    Object.assign(env, {
      WEB_PUSH_PUBLIC_KEY: vapid.publicKey,
      WEB_PUSH_PRIVATE_KEY: vapid.privateKey,
      WEB_PUSH_SUBJECT: "mailto:test@example.com",
    });
    expect(await route.GET().json()).toEqual({ publicKey: vapid.publicKey });

    expect((await call("PUT", body, { "x-kino-abo": "" })).status).toBe(403);
    expect(
      (await call("PUT", body, { "sec-fetch-site": "cross-site" })).status,
    ).toBe(403);
    const reject = async (input: unknown) =>
      expect((await call("PUT", input)).status).toBe(400);
    await reject({ ...body, padding: "x".repeat(70_000) });
    await reject({
      ...body,
      searches: Array.from({ length: 11 }, () => search("daily")),
    });
    await reject({
      ...body,
      subscription: { ...subscription, endpoint: "https://localhost/a" },
    });
    await reject({
      ...body,
      subscription: {
        ...subscription,
        keys: {
          ...subscription.keys,
          p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString(
            "base64url",
          ),
        },
      },
    });
    expect(await db.kinoAbo.count()).toBe(0);

    const saved = await call("PUT", body);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ ok: true });
    const intruder = {
      ...subscription,
      keys: { ...subscription.keys, auth: browser().keys.auth },
    };
    expect(
      (await call("PUT", { subscription: intruder, searches: [] })).status,
    ).toBe(403);
    expect(
      (await call("PATCH", { subscription: intruder, language: "en" })).status,
    ).toBe(403);
    expect((await call("PATCH", { subscription, language: "fr" })).status).toBe(
      400,
    );
    await call("DELETE", { subscription: intruder });
    expect(await db.kinoAbo.count()).toBe(1);
    expect((await call("DELETE", { subscription })).status).toBe(200);
    expect(await db.kinoAbo.count()).toBe(0);
  });

  test("changing alert language preserves seen and pending screenings", async () => {
    const subscription = browser();
    await addShowing(at(6, 18));
    await replaceKinoAbo(
      db,
      subscription,
      [search("instant")],
      searchMatches,
      at(5, 12),
      "en",
    );
    await addShowing(at(6, 19));
    expect(await run(at(5, 13))).toEqual([
      "One new showtime matches your cinema alerts.",
    ]);
    await addShowing(at(6, 20));
    const response = await route.PATCH(
      new NextRequest("https://waslaeuft.in/api/kino-abo", {
        method: "PATCH",
        headers: { "x-kino-abo": "1" },
        body: JSON.stringify({ subscription, language: "de" }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await run(at(5, 14))).toEqual([oneNew]);
    expect(await run(at(5, 15))).toEqual([]);
  });

  test("instant searches skip the baseline and report each new showing once", async () => {
    const subscription = browser();
    const searches = [search("instant"), search("instant", { title: "film" })];
    const existing = await addShowing(at(6, 20));
    await save(subscription, searches, at(5, 12));
    expect(await run(at(5, 12, 10))).toEqual([]);

    const added = await addShowing(at(6, 21));
    // Saving the same searches again must not swallow the pending alert.
    await save(subscription, searches, at(5, 12, 15));
    expect(await run(at(5, 12, 20))).toEqual([oneNew]);
    expect(await run(at(5, 12, 30))).toEqual([]);

    // Withdrawn and reinstated showings keep their ID.
    const list = (isListed: boolean) =>
      db.showing.updateMany({
        where: { id: { in: [existing, added] } },
        data: { isListed },
      });
    await list(false);
    await addShowing(at(6, 22));
    expect(await run(at(5, 12, 40))).toEqual([oneNew]);
    await list(true);
    expect(await run(at(5, 12, 50))).toEqual([]);

    // Changed filters start over with what the user can already see.
    await addShowing(at(6, 23));
    await save(
      subscription,
      [{ ...searches[0]!, timeWindow: "18" }],
      at(5, 13),
    );
    expect(await run(at(5, 13, 10))).toEqual([]);
  });

  test("overlapping searches share the limit and removal remains possible after growth", async () => {
    const subscription = browser();
    const instant = search("instant"),
      daily = search("daily", { title: "film" });
    const both = [instant, daily];
    const results = Array.from({ length: 30000 }, (_, i) => ({ id: i + 1 }));
    const replace = (filters: Search[]) =>
      replaceKinoAbo(db, subscription, filters, async () => results, at(5, 12));
    expect(await replace(both)).toBe("saved");
    results.push({ id: 30001 });
    expect(await replace([...both, search("instant", { title: "New" })])).toBe(
      "too-broad",
    );
    const sent = await runKinoAbos(
      db,
      async () => "sent",
      async () => Array.from({ length: 30001 }, (_, i) => ({ id: i + 30001 })),
      at(5, 13),
    );
    expect(sent.sent).toBe(1);
    expect(await replace([daily])).toBe("saved");
  });

  test("removing the instant search does not repeat its alerts in the daily digest", async () => {
    const subscription = browser();
    const daily = search("daily", { title: "Film" });
    await save(subscription, [search("instant"), daily], at(5, 12));
    await addShowing(at(7, 20));
    expect(await run(at(5, 13))).toEqual([oneNew]);
    await save(subscription, [daily], at(5, 14));
    expect(await run(at(6, 8))).toEqual([]);
  });

  test("case-only title changes preserve pending alerts", async () => {
    const subscription = browser();
    const original = search("instant", { title: "Film" });
    await save(subscription, [original], at(5, 12));
    await addShowing(at(7, 20));
    await save(subscription, [{ ...original, title: "FILM" }], at(5, 13));
    expect(await run(at(5, 14))).toEqual([oneNew]);
    expect(await run(at(5, 15))).toEqual([]);
  });

  test("English retry restores history without losing its root language", async () => {
    const subscription = browser();
    await replaceKinoAbo(
      db,
      subscription,
      [search("instant")],
      searchMatches,
      at(5, 12),
      "en",
    );
    const id = await addShowing(at(7, 20));
    const english = "One new showtime matches your cinema alerts.";
    expect(await run(at(5, 13), "retry")).toEqual([english]);
    const retry = await db.kinoAbo.findFirstOrThrow();
    expect(retry.searches).toMatchObject({ language: "en", delivered: [] });
    expect(await run(at(5, 13, 5))).toEqual([]);
    expect(await run(at(5, 13, 10))).toEqual([english]);
    const sent = await db.kinoAbo.findFirstOrThrow();
    expect(sent.searches).toMatchObject({ language: "en", delivered: [id] });
    expect(await run(at(5, 14))).toEqual([]);
  });

  test("overnight matches wait until morning and expired starts drop out", async () => {
    await save(browser(), [search("instant")], at(5, 21, 50));
    await addShowing(at(6, 7));
    await addShowing(at(6, 14));
    expect(await run(at(5, 22))).toEqual([]);
    expect(await run(at(6, 7, 50))).toEqual([]);
    expect(await run(at(6, 8))).toEqual([oneNew]);
    expect(await run(at(6, 8, 10))).toEqual([]);
  });

  test("daily searches report new showings once a day from 08:00 in Berlin", async () => {
    await addShowing(at(7, 20));
    await save(browser(), [search("daily")], at(5, 12));
    await addShowing(at(7, 21));
    expect(await run(at(5, 13))).toEqual([]);
    expect(await run(at(6, 7, 50))).toEqual([]);
    expect(await run(at(6, 8))).toEqual([oneNew]);
    await addShowing(at(7, 22));
    expect(await run(at(6, 8, 10))).toEqual([]);
    expect(await run(at(7, 8))).toEqual([oneNew]);
    expect(await run(at(8, 8))).toEqual([]);
  });

  test("weekly searches send the programme once, on Mondays from 08:00 in Berlin", async () => {
    await addShowing(at(10, 20));
    await addShowing(at(12, 20));
    await save(browser(), [search("weekly")], at(4, 9));
    expect(await run(at(4, 9, 10))).toEqual([]);
    expect(await run(at(5, 9))).toEqual([]);
    expect(await run(at(11, 7, 50))).toEqual([]);
    expect(await run(at(11, 8))).toEqual([
      "Eine Vorstellung im Programm der nächsten 7 Tage.",
    ]);
    expect(await run(at(11, 8, 10))).toEqual([]);
  });

  test("rejected pushes are retried later, uncertain ones never, gone browsers are deleted", async () => {
    const subscription = browser();
    await save(subscription, [search("instant")], at(5, 12));
    await addShowing(at(6, 20));
    expect(await run(at(5, 12, 10), "retry")).toHaveLength(1);
    expect(await run(at(5, 12, 15))).toEqual([]);
    expect(await run(at(5, 12, 20), "unknown")).toEqual([oneNew]);
    expect(await run(at(5, 13))).toEqual([]);
    await addShowing(at(6, 21));
    expect(await run(at(5, 14), "gone")).toHaveLength(1);
    expect(await db.kinoAbo.count()).toBe(0);

    expect(pushFailure({ statusCode: 410 })).toBe("gone");
    expect(pushFailure({ statusCode: 429 })).toBe("retry");
    expect(pushFailure({ code: "ENOTFOUND" })).toBe("retry");
    expect(pushFailure(new Error("Socket timeout"))).toBe("unknown");
  });

  test("two workers send one push", async () => {
    await save(browser(), [search("instant")], at(5, 12));
    await addShowing(at(6, 20));
    const sent = await Promise.all([run(at(5, 13)), run(at(5, 13))]);
    expect(sent.flat()).toEqual([oneNew]);
  });

  test("expired, abandoned and switched-off subscriptions are deleted", async () => {
    await save(
      { ...browser(), expirationTime: at(6, 0).getTime() },
      [search("daily")],
      at(5, 12),
    );
    await save(browser(), [search("daily")], new Date("2026-06-01T12:00:00Z"));
    const active = browser();
    await save(active, [search("daily")], at(5, 12));
    await runKinoAbos(db, null, searchMatches, at(6, 12));
    expect(await db.kinoAbo.findMany({ select: { endpoint: true } })).toEqual([
      { endpoint: active.endpoint },
    ]);
    await save(active, [search("off")], at(6, 12));
    expect(await db.kinoAbo.count()).toBe(0);
  });
});
