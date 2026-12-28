import { sendNotification } from "web-push";

import type {
  KinoAboSender,
  PushOutcome,
} from "@waslaeuftin/helpers/notifications/kinoAboDelivery";
import { env } from "@waslaeuftin/env";
import { isPushEndpoint } from "@waslaeuftin/helpers/notifications/kinoAboDelivery";

/** Null when push is not configured or no worker would ever deliver. */
export function getVapidDetails() {
  const {
    WEB_PUSH_PUBLIC_KEY: publicKey,
    WEB_PUSH_PRIVATE_KEY: privateKey,
    WEB_PUSH_SUBJECT: subject,
  } = env;
  if (process.env.BACKGROUND_JOBS_ENABLED === "false") return null;
  return publicKey && privateKey && subject
    ? { publicKey, privateKey, subject }
    : null;
}

// The request never reached the push service, so a retry cannot repeat a push.
const NOT_CONNECTED = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"];

// Never log these errors: they contain the endpoint.
export function pushFailure(error: unknown): PushOutcome {
  const { statusCode, code } = error as { statusCode?: number; code?: string };
  if (statusCode === 404 || statusCode === 410) return "gone";
  if (statusCode || (code && NOT_CONNECTED.includes(code))) return "retry";
  return "unknown";
}

export function createWebPushSender(): KinoAboSender | null {
  const vapidDetails = getVapidDetails();
  if (!vapidDetails) return null;
  return async (subscription, message) => {
    if (!isPushEndpoint(subscription.endpoint)) return "gone";
    try {
      await sendNotification(subscription, JSON.stringify(message), {
        vapidDetails,
        TTL: 12 * 3600,
        timeout: 10_000,
      });
      return "sent";
    } catch (error) {
      return pushFailure(error);
    }
  };
}
