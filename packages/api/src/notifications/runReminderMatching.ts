import { createHash, randomUUID } from "node:crypto";

import type { db as prismaDb } from "@waslaeuftin/db";
import { getScheduleTimeZone, scheduleDateKey } from "@waslaeuftin/core/date";

type DbClient = typeof prismaDb;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const LIMIT = 100;
const TIME_BUDGET_MS = 45_000;
const RECEIPT_BUDGET_MS = 5_000;
const tokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export interface ReminderPushMessage {
  to: string;
  title: string;
  body: string;
  data: {
    type: "reminder";
    tmdbMovieId: number;
    movieName: string;
    cinemaId: number;
    cinemaSlug: string;
    date: string;
  };
}

export type PushOutcome =
  | { status: "accepted"; ticketId: string }
  | { status: "retry" | "invalid" | "failed" | "unknown" };
export interface ReceiptOutcome {
  status: "delivered" | "pending" | "retry" | "invalid" | "failed";
}

export interface PushSender {
  /** Exactly one outcome per input, in input order. No outcome implies UNKNOWN. */
  send(messages: ReminderPushMessage[]): Promise<PushOutcome[]>;
  receipts?(ticketIds: string[]): Promise<Record<string, ReceiptOutcome>>;
}

export interface ReminderMatchingResult {
  candidates: number;
  /** Expo ticket acceptances, NOT confirmed device deliveries. */
  matched: number;
}

/** Reconcile tickets separately from acceptance. Missing receipts are never resent. */
const checkReceipts = async (
  db: DbClient,
  sender: PushSender,
  now: Date,
  deadline: number,
) => {
  if (!sender.receipts || performance.now() >= deadline) return;
  const attempts = await db.reminderPushAttempt.findMany({
    where: { state: "ACCEPTED", nextReceiptAt: { lte: now } },
    orderBy: [{ nextReceiptAt: "asc" }, { id: "asc" }],
    take: LIMIT,
    select: {
      id: true,
      reminderId: true,
      ticketId: true,
      tokenHash: true,
      createdAt: true,
      reminder: { select: { deviceId: true, deliveryAttempts: true } },
    },
  });
  if (!attempts.length) return;
  let receipts: Record<string, ReceiptOutcome> | null = {};
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const remaining = deadline - performance.now();
    if (remaining <= 0) return;
    receipts = await Promise.race([
      sender.receipts(
        attempts.flatMap((a) => (a.ticketId ? [a.ticketId] : [])),
      ),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), remaining);
      }),
    ]);
  } catch {
    // Provider errors can contain tokens; deliberately do not log raw errors.
  } finally {
    clearTimeout(timeout);
  }
  // A timed-out request may finish later; it must not mutate database state.
  if (!receipts) return;
  for (const attempt of attempts) {
    if (performance.now() >= deadline) break;
    const outcome = attempt.ticketId ? receipts[attempt.ticketId] : undefined;
    const pending = !outcome || outcome.status === "pending";
    const state = pending
      ? now.getTime() - attempt.createdAt.getTime() > DAY
        ? "UNKNOWN"
        : "ACCEPTED"
      : outcome.status.toUpperCase();
    await db.$transaction(async (tx) => {
      // Match deletion's cascade order: Device -> Reminder -> Attempt. In
      // particular, never claim an attempt before locking its parent reminder.
      if (state === "INVALID") {
        await tx.$queryRaw`SELECT id FROM "Device" WHERE id = ${attempt.reminder.deviceId} FOR UPDATE`;
      }
      const parents = await tx.$queryRaw<{ id: number }[]>`
        SELECT id FROM "Reminder" WHERE id = ${attempt.reminderId} FOR UPDATE
      `;
      if (!parents.length) return;
      const claimed = await tx.reminderPushAttempt.updateMany({
        where: {
          id: attempt.id,
          state: "ACCEPTED",
          nextReceiptAt: { lte: now },
        },
        data: {
          state,
          nextReceiptAt:
            state === "ACCEPTED" ? new Date(now.getTime() + 15 * MINUTE) : null,
        },
      });
      if (!claimed.count) return;
      if (state === "ACCEPTED") return;
      if (state === "INVALID") {
        const device = await tx.device.findUnique({
          where: { id: attempt.reminder.deviceId },
          select: { expoPushToken: true },
        });
        const token = device?.expoPushToken;
        if (token && tokenHash(token) === attempt.tokenHash) {
          await tx.device.updateMany({
            where: { id: attempt.reminder.deviceId, expoPushToken: token },
            data: { expoPushToken: null },
          });
        }
      }
      const retry =
        (state === "RETRY" || state === "INVALID") &&
        attempt.reminder.deliveryAttempts < 8;
      await tx.reminder.updateMany({
        where: {
          id: attempt.reminderId,
          reservationId: attempt.id,
          deliveryState: "ACCEPTED",
        },
        data: {
          deliveryState: retry
            ? "PENDING"
            : state === "RETRY"
              ? "FAILED"
              : state,
          ...(!pending && state !== "DELIVERED" ? { notifiedAt: null } : {}),
          ...(retry
            ? { nextAttemptAt: new Date(now.getTime() + 15 * MINUTE) }
            : {}),
        },
      });
    });
  }
};

/**
 * Time-bounded queue: pages of 100, one earliest showing per reminder per run.
 * The budget stops new work, not an in-flight send or its persistence.
 * Reserve before sending; expired SENDING work is UNKNOWN, never auto-retried.
 * Expo has no idempotency key: a crash after send cannot guarantee exactly once.
 */
export const runReminderMatching = async (
  db: DbClient,
  sender: PushSender,
  { timeBudgetMs = TIME_BUDGET_MS }: { timeBudgetMs?: number } = {},
): Promise<ReminderMatchingResult> => {
  const startedAt = performance.now();
  const deadline = startedAt + timeBudgetMs;
  const now = new Date();
  // Reserve at least three quarters of the run for matching, even if the
  // receipt provider never settles. Receipt work is also capped at 5 seconds.
  await checkReceipts(
    db,
    sender,
    now,
    startedAt + Math.min(RECEIPT_BUDGET_MS, timeBudgetMs / 4),
  );
  if (performance.now() >= deadline) return { candidates: 0, matched: 0 };

  // Recover only work for which sending had not yet started. A fenced CAS below
  // prevents a paused former owner from sending after its reservation expires.
  const expired = await db.reminder.findMany({
    where: {
      deliveryState: { in: ["RESERVED", "SENDING"] },
      reservedUntil: { lt: now },
    },
    select: { id: true, reservationId: true, deliveryState: true },
    orderBy: [{ reservedUntil: "asc" }, { id: "asc" }],
    take: LIMIT,
  });
  for (const item of expired) {
    if (performance.now() >= deadline) break;
    await db.$transaction(async (tx) => {
      const reserved = item.deliveryState === "RESERVED";
      const updated = await tx.reminder.updateMany({
        where: {
          id: item.id,
          reservationId: item.reservationId,
          deliveryState: item.deliveryState,
          reservedUntil: { lt: now },
        },
        data: {
          deliveryState: reserved ? "PENDING" : "UNKNOWN",
          reservedUntil: null,
          ...(reserved ? { reservationId: null } : {}),
        },
      });
      if (updated.count && item.reservationId) {
        await tx.reminderPushAttempt.updateMany({
          where: { id: item.reservationId, state: item.deliveryState },
          data: { state: reserved ? "ABANDONED" : "UNKNOWN" },
        });
      }
    });
  }

  let candidates = 0;
  let matched = 0;
  const visited = new Set<number>();
  let after: { id: number; nextAttemptAt: Date } | undefined;
  while (performance.now() < deadline) {
    const reminders = await db.reminder.findMany({
      where: {
        notifiedAt: null,
        deliveryState: "PENDING",
        nextAttemptAt: { lte: now },
        device: { expoPushToken: { not: null } },
        // Keyset pagination is independent of updates/deletions of earlier rows.
        // Even a lost claim or failed pre-send fence is visited only once per run.
        ...(after
          ? {
              OR: [
                { nextAttemptAt: { gt: after.nextAttemptAt } },
                { nextAttemptAt: after.nextAttemptAt, id: { gt: after.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
      take: LIMIT,
      select: {
        id: true,
        nextAttemptAt: true,
        deviceId: true,
        tmdbMovieId: true,
        title: true,
        deliveryAttempts: true,
        device: {
          select: {
            expoPushToken: true,
            cinemaPopularity: {
              where: {
                OR: [
                  { isFavorite: true },
                  {
                    isNearby: true,
                    lastSeenAt: { gte: new Date(now.getTime() - 30 * DAY) },
                  },
                ],
              },
              select: { cinemaId: true },
              take: 400,
              orderBy: { cinemaId: "asc" },
            },
          },
        },
      },
    });
    if (!reminders.length) break;
    if (performance.now() >= deadline) return { candidates, matched };
    const movies = await db.movie.findMany({
      where: {
        tmdbMovieId: { in: [...new Set(reminders.map((r) => r.tmdbMovieId))] },
      },
      select: { id: true, tmdbMovieId: true },
    });
    const movieIdByTmdbId = new Map(
      movies.map((movie) => [movie.tmdbMovieId, movie.id]),
    );
    for (const reminder of reminders) {
      if (performance.now() >= deadline) return { candidates, matched };
      after = { id: reminder.id, nextAttemptAt: reminder.nextAttemptAt };
      // A concurrent writer can move a previously visited row's due date.
      if (visited.has(reminder.id)) continue;
      visited.add(reminder.id);
      candidates++;
      const token = reminder.device.expoPushToken;
      if (!token) continue;
      const movieId = movieIdByTmdbId.get(reminder.tmdbMovieId);
      const showing =
        movieId !== undefined && reminder.device.cinemaPopularity.length
          ? await db.showing.findFirst({
              where: {
                isListed: true,
                dateTime: {
                  gte: new Date(),
                  lte: new Date(Date.now() + 4 * DAY),
                },
                cinemaId: {
                  in: reminder.device.cinemaPopularity.map((c) => c.cinemaId),
                },
                movieId,
              },
              orderBy: [{ dateTime: "asc" }, { id: "asc" }],
              select: {
                dateTime: true,
                cinemaId: true,
                cinema: { select: { name: true, slug: true, country: true } },
              },
            })
          : null;
      if (!showing) {
        await db.reminder.updateMany({
          where: { id: reminder.id, deliveryState: "PENDING" },
          data: { nextAttemptAt: new Date(now.getTime() + 60 * MINUTE) },
        });
        continue;
      }
      if (performance.now() >= deadline) return { candidates, matched };
      const reservationId = randomUUID();
      const reserved = await db.$transaction(async (tx) => {
        if (performance.now() >= deadline) return false;
        const claim = await tx.reminder.updateMany({
          where: {
            id: reminder.id,
            deliveryState: "PENDING",
            notifiedAt: null,
            nextAttemptAt: { lte: now },
          },
          data: {
            deliveryState: "RESERVED",
            reservationId,
            reservedUntil: new Date(Date.now() + 10 * MINUTE),
          },
        });
        if (!claim.count) return false;
        await tx.reminderPushAttempt.create({
          data: {
            id: reservationId,
            reminderId: reminder.id,
            state: "RESERVED",
            tokenHash: tokenHash(token),
          },
        });
        return true;
      });
      if (!reserved) continue;
      const sending = await db.$transaction(async (tx) => {
        if (performance.now() >= deadline) return false;
        const claim = await tx.reminder.updateMany({
          where: {
            id: reminder.id,
            deliveryState: "RESERVED",
            reservationId,
            reservedUntil: { gt: new Date() },
            device: {
              expoPushToken: token,
              cinemaPopularity: {
                some: {
                  cinemaId: showing.cinemaId,
                  OR: [
                    { isFavorite: true },
                    {
                      isNearby: true,
                      lastSeenAt: { gte: new Date(Date.now() - 30 * DAY) },
                    },
                  ],
                },
              },
            },
          },
          data: {
            deliveryState: "SENDING",
            deliveryAttempts: { increment: 1 },
          },
        });
        if (!claim.count) return false;
        await tx.reminderPushAttempt.update({
          where: { id: reservationId },
          data: { state: "SENDING" },
        });
        return true;
      });
      if (!sending || performance.now() >= deadline) {
        // No provider handoff has happened. Release only our own reservation,
        // including a SENDING transition whose database response arrived late.
        await db.$transaction(async (tx) => {
          const state = sending ? "SENDING" : "RESERVED";
          const released = await tx.reminder.updateMany({
            where: { id: reminder.id, reservationId, deliveryState: state },
            data: {
              deliveryState: "PENDING",
              reservationId: null,
              reservedUntil: null,
              ...(sending ? { deliveryAttempts: { decrement: 1 } } : {}),
            },
          });
          if (released.count) {
            await tx.reminderPushAttempt.updateMany({
              where: { id: reservationId, state },
              data: { state: "ABANDONED" },
            });
          }
        });
        continue;
      }
      let outcome: PushOutcome = { status: "unknown" };
      const english =
        showing.cinema.country === "UNITED_KINGDOM" ||
        showing.cinema.country === "IRELAND";
      try {
        const results = await sender.send([
          {
            to: token,
            title: english
              ? `🎬 ${reminder.title} is now showing near you`
              : `🎬 ${reminder.title} läuft jetzt in deiner Nähe`,
            body: english
              ? `${reminder.title} is playing at ${showing.cinema.name}. Tap for showtimes.`
              : `${reminder.title} wird im ${showing.cinema.name} gezeigt. Tippe für die Vorstellungen.`,
            data: {
              type: "reminder",
              tmdbMovieId: reminder.tmdbMovieId,
              movieName: reminder.title,
              cinemaId: showing.cinemaId,
              cinemaSlug: showing.cinema.slug,
              date: scheduleDateKey(
                showing.dateTime,
                getScheduleTimeZone(showing.cinema.country),
              ),
            },
          },
        ]);
        outcome = results[0] ?? outcome;
      } catch {
        // Ambiguous network failures must not produce a second automatic send.
      }
      const result = outcome;
      await db.$transaction(async (tx) => {
        if (result.status === "invalid") {
          await tx.$queryRaw`SELECT id FROM "Device" WHERE id = ${reminder.deviceId} FOR UPDATE`;
        }
        const retry =
          (result.status === "retry" || result.status === "invalid") &&
          reminder.deliveryAttempts + 1 < 8;
        const state = result.status.toUpperCase();
        const updated = await tx.reminder.updateMany({
          where: {
            id: reminder.id,
            reservationId,
            deliveryState: { in: ["SENDING", "UNKNOWN"] },
          },
          data: {
            deliveryState: retry
              ? "PENDING"
              : result.status === "retry"
                ? "FAILED"
                : state,
            reservedUntil: null,
            nextAttemptAt: new Date(
              Date.now() +
                Math.min(DAY, 15 * MINUTE * 2 ** reminder.deliveryAttempts),
            ),
            ...(result.status === "accepted" ? { notifiedAt: new Date() } : {}),
          },
        });
        if (!updated.count) return;
        await tx.reminderPushAttempt.update({
          where: { id: reservationId },
          data: {
            state,
            ticketId: result.status === "accepted" ? result.ticketId : null,
            nextReceiptAt:
              result.status === "accepted"
                ? new Date(Date.now() + 15 * MINUTE)
                : null,
          },
        });
        if (result.status === "invalid") {
          await tx.device.updateMany({
            where: { id: reminder.deviceId, expoPushToken: token },
            data: { expoPushToken: null },
          });
        }
      });
      if (result.status === "accepted") matched++;
    }
    if (reminders.length < LIMIT) break;
  }
  return { candidates, matched };
};
