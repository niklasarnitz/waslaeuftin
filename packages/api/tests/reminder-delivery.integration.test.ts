import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";

import type { PushSender } from "@waslaeuftin/api/internal/notifications/runReminderMatching";
import type { devicesRouter } from "@waslaeuftin/api/internal/router/devices";
import type { db as prismaDb } from "@waslaeuftin/db";
import { runReminderMatching } from "@waslaeuftin/api/internal/notifications/runReminderMatching";
import { scheduleDateKey as berlinShowingDate } from "@waslaeuftin/core/date";
import {
  MovieIdentityEvidenceSchema,
  RegisterDeviceInputSchema,
  ReportNearbyCinemasInputSchema,
} from "@waslaeuftin/validators";

test("reminder contract accepts legacy devices, explicit token removal and favorite-only profiles", () => {
  expect(
    RegisterDeviceInputSchema.parse({
      deviceId: "legacy-private-id",
      expoPushToken: null,
    }).expoPushToken,
  ).toBeNull();
  expect(
    RegisterDeviceInputSchema.parse({ deviceId: "legacy-private-id" })
      .expoPushToken,
  ).toBeUndefined();
  expect(
    RegisterDeviceInputSchema.parse({
      deviceId: "irish-device",
      country: "IRELAND",
    }).country,
  ).toBe("IRELAND");
  expect(
    MovieIdentityEvidenceSchema.parse({ releaseMarket: "IE" }).releaseMarket,
  ).toBe("IE");
  expect(
    MovieIdentityEvidenceSchema.safeParse({ releaseMarket: "XX" }).success,
  ).toBe(false);
  expect(
    ReportNearbyCinemasInputSchema.parse({
      deviceId: "legacy-private-id",
      cinemaIds: [],
      favoriteCinemaIds: [1],
    }).favoriteCinemaIds,
  ).toEqual([1]);
  expect(
    ReportNearbyCinemasInputSchema.safeParse({
      deviceId: "id",
      cinemaIds: Array(201).fill(1),
    }).success,
  ).toBe(false);
});

test("push calendar dates use Berlin across midnight and DST", () => {
  expect(berlinShowingDate(new Date("2026-12-26T23:30:00Z"))).toBe(
    "2026-12-27",
  );
  expect(berlinShowingDate(new Date("2026-03-28T23:30:00Z"))).toBe(
    "2026-03-29",
  );
  expect(berlinShowingDate(new Date("2026-10-24T22:30:00Z"))).toBe(
    "2026-10-25",
  );
});

// Run separately with DATABASE_URL=REMINDER_TEST_DATABASE_URL pointing at an
// already migrated, disposable local database named reminder_test_*.
const enabled = Boolean(process.env.REMINDER_TEST_DATABASE_URL);
describe.skipIf(!enabled)(
  "reminder delivery on PostgreSQL (no real sender)",
  () => {
    let db: typeof prismaDb;
    let caller: ReturnType<typeof devicesRouter.createCaller>;
    let cityId: number;
    let cinemaId: number;
    let otherCinemaId: number;
    let movieId: number;
    let reminderId: number;
    let metadataCreated = false;
    const tmdbMovieId = 2_000_000_001;
    const suffix = randomUUID();
    const deviceId = `reminder-test-${suffix}`;
    const token = "ExponentPushToken[synthetic-test-only]";
    const accepted: PushSender = {
      send: () =>
        Promise.resolve([{ status: "accepted", ticketId: "test-ticket" }]),
    };
    const reminder = () =>
      db.reminder.findUniqueOrThrow({ where: { id: reminderId } });
    const due = () =>
      db.reminder.update({
        where: { id: reminderId },
        data: { nextAttemptAt: new Date(0) },
      });
    const receiptDue = () =>
      db.reminderPushAttempt.updateMany({
        where: { reminderId, state: "ACCEPTED" },
        data: { nextReceiptAt: new Date(0) },
      });

    const trackMatchingQueries = () => {
      const movieQueries: Parameters<typeof db.movie.findMany>[0][] = [];
      const showingQueries: Parameters<typeof db.showing.findFirst>[0][] = [];
      const trackingDb = db.$extends({
        query: {
          movie: {
            findMany({ args, query }) {
              movieQueries.push(args);
              return query(args);
            },
          },
          showing: {
            findFirst({ args, query }) {
              showingQueries.push(args);
              return query(args);
            },
          },
        },
      }) as unknown as typeof prismaDb;
      return { trackingDb, movieQueries, showingQueries };
    };

    beforeAll(async () => {
      const url = new URL(process.env.REMINDER_TEST_DATABASE_URL ?? "");
      if (
        !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
        !url.pathname.startsWith("/reminder_test_") ||
        process.env.DATABASE_URL !== url.href
      ) {
        throw new Error(
          "Use a disposable local reminder_test_* database and identical DATABASE_URL / REMINDER_TEST_DATABASE_URL",
        );
      }
      db = (await import("@waslaeuftin/db/client")).db;
      caller = (
        await import("@waslaeuftin/api/internal/router/devices")
      ).devicesRouter.createCaller({ db, headers: new Headers() });
      const city = await db.city.create({
        data: {
          name: `Reminder test ${suffix}`,
          slug: suffix,
          country: "GERMANY",
        },
      });
      cityId = city.id;
      const cinema = await db.cinema.create({
        data: {
          name: "Reminder cinema",
          slug: `reminder-${suffix}`,
          cityId,
          country: "GERMANY",
        },
      });
      cinemaId = cinema.id;
      const other = await db.cinema.create({
        data: {
          name: "Moved cinema",
          slug: `moved-${suffix}`,
          cityId,
          country: "GERMANY",
        },
      });
      otherCinemaId = other.id;
      await db.tmdbMetadata.create({
        data: {
          tmdbId: tmdbMovieId,
          title: "Reminder movie",
          originalTitle: "Reminder movie",
          originalLanguage: "de",
        },
      });
      metadataCreated = true;
      const movie = await db.movie.create({
        data: {
          name: "Reminder movie",
          normalizedTitle: suffix,
          canonicalKey: suffix,
          tmdbMovieId,
        },
      });
      movieId = movie.id;
      await db.showing.create({
        data: {
          cinemaId,
          movieId,
          dateTime: new Date(Date.now() + 60 * 60_000),
          rawMovieName: "Reminder movie",
          showingAdditionalData: [],
        },
      });
    });
    beforeEach(async () => {
      await db.device.deleteMany({ where: { id: deviceId } });
      await caller.registerDevice({ deviceId, expoPushToken: token });
      await caller.reportNearbyCinemas({ deviceId, cinemaIds: [cinemaId] });
      const created = await caller.addReminder({
        deviceId,
        tmdbMovieId,
        title: "Reminder movie",
      });
      reminderId = created.id;
    });
    afterAll(async () => {
      if (!cityId) return;
      await db.device.deleteMany({ where: { id: deviceId } });
      if (cityId) {
        await db.showing.deleteMany({ where: { cinema: { cityId } } });
        await db.cinema.deleteMany({ where: { cityId } });
        await db.city.delete({ where: { id: cityId } });
      }
      if (movieId) await db.movie.delete({ where: { id: movieId } });
      if (metadataCreated)
        await db.tmdbMetadata.delete({ where: { tmdbId: tmdbMovieId } });
      await db.$disconnect();
    });

    test("only accepted tickets set notifiedAt and carry concrete cinema and Berlin date", async () => {
      const sent: Parameters<PushSender["send"]>[0] = [];
      const result = await runReminderMatching(db, {
        send: (messages) => {
          sent.push(...messages);
          return accepted.send(messages);
        },
      });
      expect(result.matched).toBe(1);
      expect((await reminder()).notifiedAt).not.toBeNull();
      expect(sent[0]?.data).toMatchObject({
        cinemaId,
        cinemaSlug: `reminder-${suffix}`,
        date: berlinShowingDate(new Date(Date.now() + 60 * 60_000)),
      });
      expect(
        (
          await db.reminderPushAttempt.findFirstOrThrow({
            where: { reminderId },
          })
        ).state,
      ).toBe("ACCEPTED");
    });

    test.each(["UNITED_KINGDOM", "IRELAND"] as const)(
      "a late %s showing opens its local date even after Berlin midnight",
      async (country) => {
        const sent: Parameters<PushSender["send"]>[0] = [];
        const dateTime = new Date(Date.now() + 86_400_000);
        dateTime.setUTCHours(23, 30, 0, 0);
        // In summer London is one hour ahead of UTC.
        if (
          berlinShowingDate(dateTime, "Europe/London") !==
          dateTime.toISOString().slice(0, 10)
        )
          dateTime.setUTCHours(22);
        const expected = dateTime.toISOString().slice(0, 10);
        expect(berlinShowingDate(dateTime)).not.toBe(expected);
        await db.cinema.update({
          where: { id: otherCinemaId },
          data: { country },
        });
        try {
          await db.showing.create({
            data: {
              cinemaId: otherCinemaId,
              movieId,
              dateTime,
              rawMovieName: "Reminder movie",
              showingAdditionalData: [],
            },
          });
          await caller.reportNearbyCinemas({
            deviceId,
            cinemaIds: [otherCinemaId],
          });
          await runReminderMatching(db, {
            send: (messages) => {
              sent.push(...messages);
              return accepted.send(messages);
            },
          });
          expect(sent[0]?.data).toMatchObject({
            cinemaId: otherCinemaId,
            date: expected,
          });
          expect(sent[0]?.body).toContain("is playing at");
        } finally {
          await db.showing.deleteMany({
            where: { cinemaId: otherCinemaId, movieId },
          });
          await db.cinema.update({
            where: { id: otherCinemaId },
            data: { country: "GERMANY" },
          });
        }
      },
    );

    test("a page resolves duplicate TMDB IDs once and queries showings by the internal movie ID", async () => {
      const secondDeviceId = `${deviceId}-second`;
      await caller.registerDevice({
        deviceId: secondDeviceId,
        expoPushToken: token,
      });
      try {
        await caller.reportNearbyCinemas({
          deviceId: secondDeviceId,
          favoriteCinemaIds: [cinemaId],
        });
        await caller.addReminder({
          deviceId: secondDeviceId,
          tmdbMovieId,
          title: "Same movie",
        });
        const { trackingDb, movieQueries, showingQueries } =
          trackMatchingQueries();
        expect(await runReminderMatching(trackingDb, accepted)).toEqual({
          candidates: 2,
          matched: 2,
        });
        expect(movieQueries).toEqual([
          {
            where: { tmdbMovieId: { in: [tmdbMovieId] } },
            select: { id: true, tmdbMovieId: true },
          },
        ]);
        expect(showingQueries).toHaveLength(2);
        for (const query of showingQueries) {
          expect(query).toMatchObject({
            where: { movieId, isListed: true, cinemaId: { in: [cinemaId] } },
            orderBy: [{ dateTime: "asc" }, { id: "asc" }],
          });
          expect(query?.where).not.toHaveProperty("movie");
        }
      } finally {
        await db.device.deleteMany({ where: { id: secondDeviceId } });
      }
    });

    test("two overlapping runs hand off the reminder exactly once", async () => {
      let sends = 0;
      const sender: PushSender = {
        send: (messages) => {
          sends++;
          return accepted.send(messages);
        },
      };
      await Promise.all([
        runReminderMatching(db, sender),
        runReminderMatching(db, sender),
      ]);
      expect(sends).toBe(1);
      expect(
        await db.reminderPushAttempt.count({ where: { reminderId } }),
      ).toBe(1);
    });

    test("explicit transient rejections retry with backoff, invalid tokens are removed", async () => {
      await runReminderMatching(db, {
        send: () => Promise.resolve([{ status: "retry" }]),
      });
      expect(await reminder()).toMatchObject({
        deliveryState: "PENDING",
        notifiedAt: null,
        deliveryAttempts: 1,
      });
      expect((await reminder()).nextAttemptAt.getTime()).toBeGreaterThan(
        Date.now(),
      );
      expect((await runReminderMatching(db, accepted)).candidates).toBe(0);
      await due();
      await runReminderMatching(db, {
        send: () => Promise.resolve([{ status: "invalid" }]),
      });
      expect(
        (await db.device.findUniqueOrThrow({ where: { id: deviceId } }))
          .expoPushToken,
      ).toBeNull();
      expect((await reminder()).notifiedAt).toBeNull();
      await caller.registerDevice({ deviceId, expoPushToken: `${token}new` });
      await due();
      expect((await runReminderMatching(db, accepted)).matched).toBe(1);
    });

    test("unknown sends and expired SENDING leases never auto-resend", async () => {
      await runReminderMatching(db, {
        send: () => Promise.reject(new Error("synthetic timeout")),
      });
      expect(await reminder()).toMatchObject({
        deliveryState: "UNKNOWN",
        notifiedAt: null,
      });
      expect((await runReminderMatching(db, accepted)).candidates).toBe(0);
      await db.reminder.update({
        where: { id: reminderId },
        data: { deliveryState: "SENDING", reservedUntil: new Date(0) },
      });
      expect((await runReminderMatching(db, accepted)).matched).toBe(0);
      expect((await reminder()).deliveryState).toBe("UNKNOWN");
    });

    test("a database failure after send does not permit a second handoff", async () => {
      let sent = false;
      const failingDb = new Proxy(db, {
        get(target, key) {
          if (key === "$transaction")
            return (...args: Parameters<typeof db.$transaction>) => {
              if (sent) throw new Error("synthetic persistence failure");
              return db.$transaction(...args);
            };
          return Reflect.get(target, key) as unknown;
        },
      });
      const error = await runReminderMatching(failingDb, {
        send: (messages) => {
          sent = true;
          return accepted.send(messages);
        },
      }).catch((cause: unknown) => cause);
      expect(error).toEqual(new Error("synthetic persistence failure"));
      expect((await reminder()).deliveryState).toBe("SENDING");
      await db.reminder.update({
        where: { id: reminderId },
        data: { reservedUntil: new Date(0) },
      });
      expect((await runReminderMatching(db, accepted)).matched).toBe(0);
      expect((await reminder()).deliveryState).toBe("UNKNOWN");
    });

    test("expired RESERVED leases can be safely reclaimed", async () => {
      await db.reminder.update({
        where: { id: reminderId },
        data: {
          deliveryState: "RESERVED",
          reservedUntil: new Date(0),
          reservationId: "old",
        },
      });
      await db.reminderPushAttempt.create({
        data: {
          id: "old",
          reminderId,
          state: "RESERVED",
          tokenHash: "synthetic",
        },
      });
      expect((await runReminderMatching(db, accepted)).matched).toBe(1);
      expect(
        (
          await db.reminderPushAttempt.findUniqueOrThrow({
            where: { id: "old" },
          })
        ).state,
      ).toBe("ABANDONED");
    });

    test("receipt success is separate from acceptance; missing receipts never resend", async () => {
      await runReminderMatching(db, accepted);
      await receiptDue();
      await runReminderMatching(db, {
        ...accepted,
        receipts: () => Promise.resolve({}),
      });
      expect((await reminder()).deliveryState).toBe("ACCEPTED");
      await receiptDue();
      await runReminderMatching(db, {
        ...accepted,
        receipts: () =>
          Promise.resolve({ "test-ticket": { status: "delivered" } }),
      });
      expect((await reminder()).deliveryState).toBe("DELIVERED");
    });

    test.each(["reminder", "device"] as const)(
      "receipt reconciliation waits on the %s parent before locking its attempt during cascade deletion",
      async (parent) => {
        await runReminderMatching(db, accepted);
        await receiptDue();
        const locked = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const deletion = db.$transaction(async (tx) => {
          if (parent === "device") {
            await tx.$queryRaw`SELECT id FROM "Device" WHERE id = ${deviceId} FOR UPDATE`;
          } else {
            await tx.$queryRaw`SELECT id FROM "Reminder" WHERE id = ${reminderId} FOR UPDATE`;
          }
          locked.resolve();
          await release.promise;
          if (parent === "device") {
            await tx.device.delete({ where: { id: deviceId } });
          } else {
            await tx.reminder.delete({ where: { id: reminderId } });
          }
        });
        await locked.promise;
        const matching = runReminderMatching(db, {
          ...accepted,
          receipts: () =>
            Promise.resolve({
              "test-ticket": {
                status: parent === "device" ? "invalid" : "delivered",
              },
            }),
        });
        try {
          let waitingQuery: string | undefined;
          const deadline = performance.now() + 2_000;
          while (!waitingQuery && performance.now() < deadline) {
            const waiting = await db.$queryRaw<{ query: string }[]>`
              SELECT query FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'
            `;
            waitingQuery = waiting[0]?.query;
            if (!waitingQuery) await Bun.sleep(5);
          }
          // The old order held the attempt and blocked on UPDATE Reminder /
          // Device here. Releasing deletion then produced the inverse cycle.
          expect(waitingQuery).toMatch(
            parent === "device"
              ? /SELECT id FROM "Device".*FOR UPDATE/s
              : /SELECT id FROM "Reminder".*FOR UPDATE/s,
          );
        } finally {
          release.resolve();
          await Promise.all([deletion, matching]);
        }
        expect(
          await db.reminderPushAttempt.count({ where: { reminderId } }),
        ).toBe(0);
        expect(
          await db.reminder.findUnique({ where: { id: reminderId } }),
        ).toBeNull();
      },
    );

    test("invalid receipts remove old tokens but never a replacement token", async () => {
      await runReminderMatching(db, accepted);
      await caller.registerDevice({
        deviceId,
        expoPushToken: "replacement-token",
      });
      await receiptDue();
      await runReminderMatching(db, {
        ...accepted,
        receipts: () =>
          Promise.resolve({ "test-ticket": { status: "invalid" } }),
      });
      expect(
        (await db.device.findUniqueOrThrow({ where: { id: deviceId } }))
          .expoPushToken,
      ).toBe("replacement-token");
      expect(await reminder()).toMatchObject({
        deliveryState: "PENDING",
        notifiedAt: null,
      });
    });

    test("a failed radius lookup still removes favorites without renewing old locations", async () => {
      await caller.reportNearbyCinemas({
        deviceId,
        favoriteCinemaIds: [cinemaId, otherCinemaId],
      });
      await db.deviceCinemaPopularity.updateMany({
        where: { deviceId },
        data: { lastSeenAt: new Date(0) },
      });
      await caller.reportNearbyCinemas({ deviceId, favoriteCinemaIds: [] });
      expect(
        await db.deviceCinemaPopularity.findMany({
          where: { deviceId },
          select: {
            cinemaId: true,
            isNearby: true,
            isFavorite: true,
            lastSeenAt: true,
          },
        }),
      ).toEqual([
        {
          cinemaId,
          isNearby: true,
          isFavorite: false,
          lastSeenAt: new Date(0),
        },
      ]);
      expect((await runReminderMatching(db, accepted)).matched).toBe(0);
    });

    test("a move replaces historical popularity; empty radius clears; favorites work without GPS", async () => {
      await db.deviceCinemaPopularity.updateMany({
        where: { deviceId },
        data: { count: 100 },
      });
      await caller.reportNearbyCinemas({
        deviceId,
        cinemaIds: [otherCinemaId],
      });
      expect(
        (await db.deviceCinemaPopularity.findMany({ where: { deviceId } })).map(
          (c) => c.cinemaId,
        ),
      ).toEqual([otherCinemaId]);
      expect((await runReminderMatching(db, accepted)).matched).toBe(0);
      await caller.reportNearbyCinemas({
        deviceId,
        cinemaIds: [],
        favoriteCinemaIds: [cinemaId],
      });
      await due();
      expect((await runReminderMatching(db, accepted)).matched).toBe(1);
      await caller.reportNearbyCinemas({ deviceId, cinemaIds: [] });
      expect(
        await db.deviceCinemaPopularity.count({
          where: { deviceId, isFavorite: true },
        }),
      ).toBe(1);
      await caller.reportNearbyCinemas({
        deviceId,
        cinemaIds: [],
        favoriteCinemaIds: [],
      });
      expect(
        await db.deviceCinemaPopularity.count({ where: { deviceId } }),
      ).toBe(0);
    });

    test("nearby profiles expire, explicit token clearing prevents matching", async () => {
      await db.deviceCinemaPopularity.updateMany({
        where: { deviceId },
        data: { lastSeenAt: new Date(0) },
      });
      expect((await runReminderMatching(db, accepted)).matched).toBe(0);
      await caller.reportNearbyCinemas({ deviceId, cinemaIds: [cinemaId] });
      await caller.registerDevice({ deviceId, expoPushToken: null });
      await due();
      expect((await runReminderMatching(db, accepted)).candidates).toBe(0);
    });

    test("one run reaches the matching 201st reminder behind two unmatched pages", async () => {
      await db.reminder.update({
        where: { id: reminderId },
        data: { nextAttemptAt: new Date(1) },
      });
      await db.reminder.createMany({
        data: Array.from({ length: 200 }, (_, index) => ({
          deviceId,
          tmdbMovieId: 1_000_000 + index,
          title: "No programme",
          nextAttemptAt: new Date(0),
        })),
      });
      const { trackingDb, movieQueries, showingQueries } =
        trackMatchingQueries();
      expect(await runReminderMatching(trackingDb, accepted)).toEqual({
        candidates: 201,
        matched: 1,
      });
      expect(movieQueries.map((query) => query?.where?.tmdbMovieId)).toEqual([
        { in: Array.from({ length: 100 }, (_, index) => 1_000_000 + index) },
        { in: Array.from({ length: 100 }, (_, index) => 1_000_100 + index) },
        { in: [tmdbMovieId] },
      ]);
      expect(showingQueries).toHaveLength(1);
      expect(showingQueries[0]?.where).toMatchObject({ movieId });
      expect(
        await db.reminder.count({
          where: {
            deviceId,
            deliveryState: "PENDING",
            nextAttemptAt: { gt: new Date() },
          },
        }),
      ).toBe(200);
      expect((await reminder()).deliveryState).toBe("ACCEPTED");
      expect(await runReminderMatching(db, accepted)).toEqual({
        candidates: 0,
        matched: 0,
      });
    });

    test("unchanged candidates are visited once, even if a concurrent writer moves their due date", async () => {
      await db.reminder.deleteMany({ where: { deviceId } });
      await db.reminder.createMany({
        data: Array.from({ length: 200 }, (_, index) => ({
          deviceId,
          tmdbMovieId: 1_000_000 + index,
          title: "No programme",
          nextAttemptAt: new Date(0),
        })),
      });
      const visited: number[] = [];
      let firstId: number | undefined;
      const unchangedDb = new Proxy(db, {
        get(target, key) {
          if (key === "reminder") {
            return new Proxy(target.reminder, {
              get(model, method) {
                if (method === "updateMany") {
                  return async (args: { where: { id: number } }) => {
                    visited.push(args.where.id);
                    firstId ??= args.where.id;
                    if (visited.length > 200)
                      throw new Error("candidate reprocessed");
                    if (visited.length === 200) {
                      await db.reminder.update({
                        where: { id: firstId },
                        data: { nextAttemptAt: new Date(1) },
                      });
                    }
                    return { count: 0 };
                  };
                }
                return Reflect.get(model, method) as unknown;
              },
            });
          }
          return Reflect.get(target, key) as unknown;
        },
      });
      expect(await runReminderMatching(unchangedDb, accepted)).toEqual({
        candidates: 200,
        matched: 0,
      });
      expect(new Set(visited).size).toBe(200);
    });

    test("budget exhaustion finishes an in-flight send and leaves untouched work for the next run", async () => {
      await db.reminder.create({
        data: {
          deviceId,
          tmdbMovieId: 1_000_000,
          title: "Later candidate",
        },
      });
      let elapsed = 0;
      const clock = spyOn(performance, "now").mockImplementation(() => elapsed);
      try {
        expect(
          await runReminderMatching(db, {
            send: (messages) => {
              elapsed = 45_001;
              return accepted.send(messages);
            },
          }),
        ).toEqual({ candidates: 1, matched: 1 });
      } finally {
        clock.mockRestore();
      }
      expect((await reminder()).deliveryState).toBe("ACCEPTED");
      expect(await runReminderMatching(db, accepted)).toEqual({
        candidates: 1,
        matched: 0,
      });
    });

    test("an exhausted budget does not reserve or send a candidate", async () => {
      expect(
        await runReminderMatching(db, accepted, { timeBudgetMs: 0 }),
      ).toEqual({ candidates: 0, matched: 0 });
      expect((await reminder()).deliveryState).toBe("PENDING");
      expect(await db.reminderPushAttempt.count()).toBe(0);
    });

    test.each(["resolve", "reject"] as const)(
      "hanging receipts leave time for new pushes and ignore a late %s",
      async (settlement) => {
        await runReminderMatching(db, accepted);
        await receiptDue();
        await db.reminder.update({
          where: { id: reminderId },
          data: { tmdbMovieId: 1_000_000 },
        });
        const pending = await db.reminder.create({
          data: { deviceId, tmdbMovieId, title: "New matching reminder" },
        });
        const receipt =
          Promise.withResolvers<Record<string, { status: "delivered" }>>();
        let sends = 0;
        expect(
          await runReminderMatching(
            db,
            {
              receipts: () => receipt.promise,
              send: (messages) => {
                sends++;
                return accepted.send(messages);
              },
            },
            { timeBudgetMs: 1_000 },
          ),
        ).toEqual({ candidates: 1, matched: 1 });
        expect(sends).toBe(1);
        if (settlement === "resolve") {
          receipt.resolve({ "test-ticket": { status: "delivered" } });
        } else {
          receipt.reject(new Error("late synthetic receipt failure"));
        }
        expect((await reminder()).deliveryState).toBe("ACCEPTED");
        expect(
          await db.reminderPushAttempt.findFirstOrThrow({
            where: { reminderId },
          }),
        ).toMatchObject({ state: "ACCEPTED", nextReceiptAt: new Date(0) });
        expect(
          await db.reminder.findUniqueOrThrow({ where: { id: pending.id } }),
        ).toMatchObject({ deliveryState: "ACCEPTED", deliveryAttempts: 1 });
      },
    );

    test.each([
      "showing",
      "reservation-start",
      "reservation",
      "sending",
    ] as const)(
      "budget exhaustion during %s never hands off a new push and leaves no lease",
      async (phase) => {
        let elapsed = 0;
        let transactions = 0;
        let sends = 0;
        const delayedDb = new Proxy(db, {
          get(target, key) {
            if (key === "showing") {
              return new Proxy(target.showing, {
                get(model, method) {
                  if (method === "findFirst") {
                    return async (
                      ...args: Parameters<typeof db.showing.findFirst>
                    ) => {
                      const result = await db.showing.findFirst(...args);
                      if (phase === "showing") elapsed = 45_001;
                      return result;
                    };
                  }
                  return Reflect.get(model, method) as unknown;
                },
              });
            }
            if (key === "$transaction") {
              return async (...args: Parameters<typeof db.$transaction>) => {
                transactions++;
                if (phase === "reservation-start" && transactions === 1)
                  elapsed = 45_001;
                const result = await db.$transaction(...args);
                if (
                  (phase === "reservation" && transactions === 1) ||
                  (phase === "sending" && transactions === 2)
                )
                  elapsed = 45_001;
                return result;
              };
            }
            return Reflect.get(target, key) as unknown;
          },
        });
        const clock = spyOn(performance, "now").mockImplementation(
          () => elapsed,
        );
        try {
          expect(
            await runReminderMatching(delayedDb, {
              send: (messages) => {
                sends++;
                return accepted.send(messages);
              },
            }),
          ).toEqual({ candidates: 1, matched: 0 });
        } finally {
          clock.mockRestore();
        }
        expect(sends).toBe(0);
        expect(await reminder()).toMatchObject({
          deliveryState: "PENDING",
          reservationId: null,
          reservedUntil: null,
          deliveryAttempts: 0,
          notifiedAt: null,
        });
        const attempts = await db.reminderPushAttempt.findMany({
          where: { reminderId },
        });
        if (phase === "showing" || phase === "reservation-start") {
          expect(attempts).toHaveLength(0);
        } else {
          expect(attempts).toHaveLength(1);
          expect(attempts[0]?.state).toBe("ABANDONED");
        }
        expect((await runReminderMatching(db, accepted)).matched).toBe(1);
      },
    );
  },
);
