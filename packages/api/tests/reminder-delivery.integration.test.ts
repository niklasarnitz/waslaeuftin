import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";

import type { PushSender } from "@waslaeuftin/api/internal/notifications/runReminderMatching";
import type { devicesRouter } from "@waslaeuftin/api/internal/router/devices";
import type { db as prismaDb } from "@waslaeuftin/db";
import { runReminderMatching } from "@waslaeuftin/api/internal/notifications/runReminderMatching";
import { scheduleDateKey as berlinShowingDate } from "@waslaeuftin/core/date";
import {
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

    test("one bounded page advances past unmatched reminders on subsequent runs", async () => {
      await db.reminder.deleteMany({ where: { deviceId } });
      await db.reminder.createMany({
        data: Array.from({ length: 101 }, (_, index) => ({
          deviceId,
          tmdbMovieId: 1_000_000 + index,
          title: "No programme",
        })),
      });
      expect((await runReminderMatching(db, accepted)).candidates).toBe(100);
      expect((await runReminderMatching(db, accepted)).candidates).toBe(1);
    });
  },
);
