import type {
  ExpoPushMessage,
  ExpoPushReceipt,
  ExpoPushTicket,
} from "expo-server-sdk";
import { expect, mock, spyOn, test } from "bun:test";

import type { ReminderPushMessage } from "@waslaeuftin/api/internal/notifications/runReminderMatching";
import { createExpoPushSender } from "@waslaeuftin/helpers/notifications/expoPushSender";

const message = (to: string): ReminderPushMessage => ({
  to,
  title: "Test",
  body: "Test",
  data: {
    type: "reminder",
    tmdbMovieId: 1,
    movieName: "Test",
    cinemaId: 2,
    cinemaSlug: "test",
    date: "2026-12-27",
  },
});
const token = "ExponentPushToken[synthetic-test-only]";
const transport = (tickets: ExpoPushTicket[]) => ({
  sendPushNotificationsAsync: mock((_messages: ExpoPushMessage[]) =>
    Promise.resolve(tickets),
  ),
  getPushNotificationReceiptsAsync: mock(() =>
    Promise.resolve({} as Record<string, ExpoPushReceipt>),
  ),
  chunkPushNotificationReceiptIds: (ids: string[]) => [ids],
});

test("mixed ticket results retain input order including invalid local tokens", async () => {
  const expo = transport([
    { status: "ok", id: "ticket-1" },
    {
      status: "error",
      message: token,
      details: { error: "DeviceNotRegistered", expoPushToken: token },
    },
    {
      status: "error",
      message: "rate limit",
      details: { error: "MessageRateExceeded" },
    },
    {
      status: "error",
      message: "too big",
      details: { error: "MessageTooBig" },
    },
  ]);
  const warn = spyOn(console, "warn").mockImplementation(() => undefined);
  const error = spyOn(console, "error").mockImplementation(() => undefined);
  const sender = createExpoPushSender(expo);
  try {
    expect(
      await sender.send([
        message("invalid-private-token"),
        ...Array.from({ length: 4 }, () => message(token)),
      ]),
    ).toEqual([
      { status: "invalid" },
      { status: "accepted", ticketId: "ticket-1" },
      { status: "invalid" },
      { status: "retry" },
      { status: "failed" },
    ]);
    expect(expo.sendPushNotificationsAsync.mock.calls[0]?.[0]).toHaveLength(4);
    // The transport returns token-bearing error text; no logging is necessary.
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
    error.mockRestore();
  }
});

test("ambiguous exceptions and missing tickets are unknown, not successful", async () => {
  const expo = transport([]);
  expect(await createExpoPushSender(expo).send([message(token)])).toEqual([
    { status: "unknown" },
  ]);
  expo.sendPushNotificationsAsync.mockImplementation(() =>
    Promise.reject(new Error(token)),
  );
  expect(await createExpoPushSender(expo).send([message(token)])).toEqual([
    { status: "unknown" },
  ]);
  expo.sendPushNotificationsAsync.mockImplementation(() =>
    Promise.reject({ statusCode: 429 }),
  );
  expect(await createExpoPushSender(expo).send([message(token)])).toEqual([
    { status: "retry" },
  ]);
});

test("multiple chunks map to the original messages", async () => {
  const expo = transport([]);
  expo.sendPushNotificationsAsync.mockImplementation(async (messages) =>
    messages.map((_, index) => ({ status: "ok", id: String(index) })),
  );
  const outcomes = await createExpoPushSender(expo).send(
    Array.from({ length: 205 }, () => message(token)),
  );
  expect(
    expo.sendPushNotificationsAsync.mock.calls.map(
      ([messages]) => messages.length,
    ),
  ).toEqual([100, 100, 5]);
  expect(outcomes).toHaveLength(205);
  expect(outcomes[204]).toEqual({ status: "accepted", ticketId: "4" });
});

test("receipts distinguish provider delivery, invalidation, retry and missing", async () => {
  const expo = transport([]);
  expo.getPushNotificationReceiptsAsync.mockImplementation(() =>
    Promise.resolve({
      delivered: { status: "ok" },
      invalid: {
        status: "error",
        message: token,
        details: { error: "DeviceNotRegistered" },
      },
      retry: {
        status: "error",
        message: "busy",
        details: { error: "MessageRateExceeded" },
      },
    }),
  );
  expect(
    await createExpoPushSender(expo).receipts?.([
      "delivered",
      "invalid",
      "retry",
      "missing",
    ]),
  ).toEqual({
    delivered: { status: "delivered" },
    invalid: { status: "invalid" },
    retry: { status: "retry" },
    missing: { status: "pending" },
  });
  expect(expo.sendPushNotificationsAsync).not.toHaveBeenCalled();
});
