import type { ExpoPushMessage } from "expo-server-sdk";
import { Expo } from "expo-server-sdk";

import type {
  PushOutcome,
  PushSender,
  ReceiptOutcome,
  ReminderPushMessage,
} from "@waslaeuftin/api/internal/notifications/runReminderMatching";

const rejection = (
  error: string | undefined,
): "invalid" | "retry" | "failed" => {
  if (error === "DeviceNotRegistered") return "invalid";
  if (
    error === "MessageRateExceeded" ||
    error === "ExpoError" ||
    error === "ProviderError"
  )
    return "retry";
  return "failed";
};

type ExpoTransport = Pick<
  Expo,
  | "sendPushNotificationsAsync"
  | "getPushNotificationReceiptsAsync"
  | "chunkPushNotificationReceiptIds"
>;

// Injecting the transport allows ticket/receipt tests without any real sends.
// Never log provider errors: their details may contain raw push tokens.
export const createExpoPushSender = (
  expo: ExpoTransport = new Expo({
    accessToken: process.env.EXPO_ACCESS_TOKEN,
  }),
): PushSender => ({
  async send(reminderMessages: ReminderPushMessage[]): Promise<PushOutcome[]> {
    const outcomes: PushOutcome[] = reminderMessages.map(() => ({
      status: "unknown",
    }));
    const valid: { index: number; message: ExpoPushMessage }[] = [];
    reminderMessages.forEach((message, index) => {
      if (!Expo.isExpoPushToken(message.to)) {
        outcomes[index] = { status: "invalid" };
        return;
      }
      valid.push({
        index,
        message: {
          to: message.to,
          title: message.title,
          body: message.body,
          data: message.data,
          sound: "default",
        },
      });
    });
    for (let offset = 0; offset < valid.length; offset += 100) {
      const chunk = valid.slice(offset, offset + 100);
      try {
        const tickets = await expo.sendPushNotificationsAsync(
          chunk.map((entry) => entry.message),
        );
        if (tickets.length !== chunk.length) continue;
        chunk.forEach((entry, index) => {
          const ticket = tickets[index];
          if (!ticket) return;
          outcomes[entry.index] =
            ticket.status === "ok"
              ? ticket.id
                ? { status: "accepted", ticketId: ticket.id }
                : { status: "unknown" }
              : { status: rejection(ticket.details?.error) };
        });
      } catch (error) {
        // HTTP 429 explicitly rejects the request. Other exceptions may follow
        // acceptance (timeout, malformed response): leave those UNKNOWN.
        if (
          typeof error === "object" &&
          error !== null &&
          "statusCode" in error &&
          error.statusCode === 429
        ) {
          for (const entry of chunk)
            outcomes[entry.index] = { status: "retry" };
        }
      }
    }
    return outcomes;
  },
  async receipts(ticketIds: string[]): Promise<Record<string, ReceiptOutcome>> {
    const outcomes: Record<string, ReceiptOutcome> = {};
    for (const chunk of expo.chunkPushNotificationReceiptIds(ticketIds)) {
      try {
        const receipts = await expo.getPushNotificationReceiptsAsync(chunk);
        for (const id of chunk) {
          const receipt = receipts[id];
          outcomes[id] = !receipt
            ? { status: "pending" }
            : receipt.status === "ok"
              ? { status: "delivered" }
              : { status: rejection(receipt.details?.error) };
        }
      } catch {
        // Missing receipts remain pending; receipt lookup never resends pushes.
      }
    }
    return outcomes;
  },
});
