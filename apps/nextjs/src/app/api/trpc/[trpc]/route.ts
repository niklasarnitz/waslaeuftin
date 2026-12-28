import { createHash } from "node:crypto";
import { type NextRequest } from "next/server";
import { captureException } from "@sentry/nextjs";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import {
  appRouter,
  createTRPCContext,
  getClientIp,
} from "@waslaeuftin/api/server";
import { env } from "@waslaeuftin/env";

/**
 * This wraps the `createTRPCContext` helper and provides the required context for the tRPC API when
 * handling a HTTP request (e.g. when you make requests from Client Components).
 */
const createContext = async (req: NextRequest) => {
  const origin = env.PASSKEY_ORIGIN;
  const token =
    origin && req.method === "POST" && req.headers.get("origin") === origin
      ? req.cookies.get(
          origin.startsWith("https:") ? "__Host-kino-session" : "kino-session",
        )?.value
      : undefined;
  return createTRPCContext({
    cinemaSessionHash: token
      ? createHash("sha256").update(token).digest("hex")
      : undefined,
    headers: req.headers,
    ip: getClientIp(req.headers),
  });
};

const handler = (req: NextRequest) =>
  fetchRequestHandler({
    allowMethodOverride: true,
    endpoint: "/api/trpc",
    req,
    router: appRouter,
    createContext: () => createContext(req),
    onError: ({ path, error }) => {
      if (env.NODE_ENV === "development") {
        console.error(
          `❌ tRPC failed on ${path ?? "<no-path>"}: ${error.code}`,
        );
      } else if (error.code === "INTERNAL_SERVER_ERROR") {
        // tRPC handles these itself, so Next's onRequestError never sees them.
        // Do not include inputs, procedure paths or request context.
        captureException(error.cause ?? error);
      }
    },
  });

export { handler as GET, handler as POST };
