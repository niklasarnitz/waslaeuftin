import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@waslaeuftin/db/client";
import { searchMatches, searchSchema } from "@waslaeuftin/helpers/kinoAbo";
import {
  deleteKinoAbo,
  MAX_SEARCHES,
  pushLanguageSchema,
  removeKinoAboSearches,
  replaceKinoAbo,
  subscriptionSchema,
  updateKinoAboLanguage,
} from "@waslaeuftin/helpers/notifications/kinoAboDelivery";
import { getVapidDetails } from "@waslaeuftin/helpers/notifications/webPushSender";

// Keys are only known at runtime, not when the image is built.
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;
const headers = { "Cache-Control": "private, no-store" };
const reply = (status: number) =>
  NextResponse.json({ ok: status === 200 }, { status, headers });

const removeInput = z.object({ subscription: subscriptionSchema });
const deleteInput = removeInput.extend({
  searchIds: z.array(z.uuid()).max(MAX_SEARCHES).optional(),
});
const languageInput = removeInput.extend({ language: pushLanguageSchema });
const replaceInput = removeInput.extend({
  language: pushLanguageSchema.default("de"),
  searches: z
    .array(searchSchema)
    .max(MAX_SEARCHES)
    .refine((list) => new Set(list.map(({ id }) => id)).size === list.length),
});

// A cross-origin page cannot set the header without CORS, which is never granted.
const isSameOrigin = (request: NextRequest) =>
  request.headers.get("x-kino-abo") === "1" &&
  (request.headers.get("sec-fetch-site") ?? "same-origin") === "same-origin";

async function readJson(request: NextRequest): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (;;) {
    const chunk = await reader?.read();
    if (!chunk || chunk.done) break;
    const bytes = chunk.value as Uint8Array;
    size += bytes.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader?.cancel();
      return null;
    }
    chunks.push(bytes);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

export function GET() {
  return NextResponse.json(
    { publicKey: getVapidDetails()?.publicKey ?? null },
    { headers },
  );
}

export async function PUT(request: NextRequest) {
  if (!isSameOrigin(request)) return reply(403);
  if (!getVapidDetails()) return reply(503);
  const input = replaceInput.safeParse(await readJson(request));
  if (!input.success) return reply(400);
  try {
    const { subscription, searches, language } = input.data;
    const result = await replaceKinoAbo(
      db,
      subscription,
      searches,
      searchMatches,
      new Date(),
      language,
    );
    return reply(
      {
        saved: 200,
        forbidden: 403,
        conflict: 409,
        "too-broad": 422,
        full: 503,
      }[result],
    );
  } catch {
    // Database exceptions can include the endpoint and its keys.
    console.error("[kino-abo] could not save a subscription");
    return reply(500);
  }
}

export async function PATCH(request: NextRequest) {
  if (!isSameOrigin(request)) return reply(403);
  const input = languageInput.safeParse(await readJson(request));
  if (!input.success) return reply(400);
  try {
    const result = await updateKinoAboLanguage(
      db,
      input.data.subscription,
      input.data.language,
    );
    return reply({ saved: 200, forbidden: 403, conflict: 409 }[result]);
  } catch {
    console.error("[kino-abo] could not update subscription language");
    return reply(500);
  }
}

export async function DELETE(request: NextRequest) {
  if (!isSameOrigin(request)) return reply(403);
  const input = deleteInput.safeParse(await readJson(request));
  if (!input.success) return reply(400);
  try {
    if (input.data.searchIds) {
      const result = await removeKinoAboSearches(
        db,
        input.data.subscription,
        input.data.searchIds,
      );
      if (result === "forbidden") return reply(403);
      if (result === "conflict") return reply(409);
      return NextResponse.json(
        { ok: true, empty: result === "empty" },
        { headers },
      );
    }
    await deleteKinoAbo(db, input.data.subscription);
    return reply(200);
  } catch {
    console.error("[kino-abo] could not delete a subscription");
    return reply(500);
  }
}
