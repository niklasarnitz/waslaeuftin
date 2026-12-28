import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@waslaeuftin/db/client";
import { env } from "@waslaeuftin/env";
import { movieLabel } from "@waslaeuftin/helpers/seo";

type Context = { params: Promise<{ action: string }> };
const secret = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/);
const movieId = z.int32().positive();
const grant = z.object({ connectionId: z.uuid(), token: secret });
const snapshot = z.object({
  connectionId: z.uuid(),
  movies: z.array(
    z.object({ tmdbId: movieId, title: z.string().trim().min(1) }),
  ),
});
const changes = z
  .object({
    connectionId: z.uuid(),
    add: z.array(movieId).max(50),
    remove: z.array(movieId).max(50),
  })
  .refine(
    ({ add, remove }) =>
      add.length + remove.length <= 50 &&
      new Set([...add, ...remove]).size === add.length + remove.length,
  );
const cookie = {
  httpOnly: true,
  path: "/api/trackerr",
  sameSite: "lax",
  secure: env.TRACKERR_ORIGIN?.startsWith("https:"),
} as const;
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};
const failure = (status: number) =>
  NextResponse.json({ ok: false }, { status, headers });

function trackerr(
  path: string,
  method: string,
  token?: string,
  body?: unknown,
) {
  return fetch(`${env.TRACKERR_ORIGIN}/api/waslaeuftin/${path}`, {
    method,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(30000),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

export async function GET(request: NextRequest, context: Context) {
  if (!env.TRACKERR_ORIGIN || (await context.params).action !== "callback")
    return failure(404);
  const query = request.nextUrl.searchParams;
  const back = (result: string) => {
    const response = new NextResponse(null, {
      status: 303,
      headers: { ...headers, Location: `/merkliste?trackerr=${result}` },
    });
    response.cookies.set("trackerr_state", "", { ...cookie, maxAge: 0 });
    return response;
  };
  const state = request.cookies.get("trackerr_state")?.value;
  if (
    !state ||
    state !== query.get("state") ||
    request.cookies.has("trackerr_grant")
  )
    return back("failed");
  if (query.get("error") === "denied") return back("denied");
  const code = secret.safeParse(query.get("code"));
  if (!code.success) return back("failed");
  try {
    const exchange = await trackerr("exchange", "POST", undefined, {
      code: code.data,
    });
    if (!exchange.ok) return back("failed");
    const { connectionId, token } = grant.parse(await exchange.json());
    const response = back("connected");
    const maxAge = 90 * 86400;
    response.cookies.set("trackerr_grant", `${connectionId}.${token}`, {
      ...cookie,
      maxAge,
    });
    // This marker only tells the browser which local changes belong to the grant.
    response.cookies.set("trackerr_connection", connectionId, {
      ...cookie,
      httpOnly: false,
      path: "/",
      maxAge,
    });
    return response;
  } catch {
    return back("failed");
  }
}

export async function POST(request: NextRequest, context: Context) {
  if (!env.TRACKERR_ORIGIN) return failure(404);
  // A cross-origin form cannot set this header. Never permit credentialed CORS here.
  if (
    request.headers.get("x-watchlist") !== "1" ||
    (request.headers.has("sec-fetch-site") &&
      request.headers.get("sec-fetch-site") !== "same-origin")
  )
    return failure(403);
  const { action } = await context.params;
  if (action === "start") {
    if (request.cookies.has("trackerr_grant")) return failure(409);
    const state = crypto.randomUUID();
    const response = NextResponse.json(
      { url: `${env.TRACKERR_ORIGIN}/connect/waslaeuftin?state=${state}` },
      { headers },
    );
    response.cookies.set("trackerr_state", state, { ...cookie, maxAge: 600 });
    return response;
  }
  if (action !== "sync" && action !== "disconnect") return failure(404);
  const input = changes.safeParse(await request.json().catch(() => null));
  if (!input.success) return failure(400);
  const { connectionId, add, remove } = input.data;
  const [id, token] =
    request.cookies.get("trackerr_grant")?.value.split(".") ?? [];
  if (id && connectionId !== id) return failure(409);
  const disconnect = action === "disconnect";
  const forget = () => {
    const response = NextResponse.json(
      { ok: disconnect },
      { headers, status: disconnect ? 200 : 401 },
    );
    response.cookies.set("trackerr_grant", "", { ...cookie, maxAge: 0 });
    response.cookies.set("trackerr_connection", "", {
      ...cookie,
      path: "/",
      httpOnly: false,
      maxAge: 0,
    });
    return response;
  };
  if (!token || !secret.safeParse(token).success) return forget();
  try {
    const write = !!(add.length || remove.length);
    const response = await trackerr(
      "watchlist",
      disconnect ? "DELETE" : write ? "PATCH" : "GET",
      token,
      write && !disconnect ? { add, remove } : undefined,
    );
    if (response.status === 401) return forget();
    if (response.status === 422 && add.length) {
      const missing = z
        .object({ error: z.literal("movie_not_found"), tmdbId: movieId })
        .parse(await response.json());
      if (add.includes(missing.tmdbId))
        return NextResponse.json(missing, { status: 422, headers });
    }
    if (!response.ok) return failure(502);
    if (disconnect) return forget();
    const list = snapshot.parse(await response.json());
    if (list.connectionId !== id) return failure(409);
    const remote = new Map(list.movies.map((m) => [m.tmdbId, m.title]));
    if (add.some((i) => !remote.has(i)) || remove.some((i) => remote.has(i)))
      return failure(502);
    const local = await db.movie.findMany({
      where: { tmdbMovieId: { in: [...remote.keys()] } },
      select: {
        id: true,
        tmdbMovieId: true,
        name: true,
        coverUrl: true,
        tmdbMetadata: { select: { releaseDate: true } },
      },
    });
    const catalog = new Map(local.map((m) => [m.tmdbMovieId, m]));
    const movies = Array.from(remote, ([tmdbId, title]) => {
      const match = catalog.get(tmdbId);
      return {
        movieId: match?.id ?? null,
        tmdbId,
        name: match ? movieLabel(match) : title,
        coverUrl: match?.coverUrl ?? null,
      };
    });
    return NextResponse.json({ movies }, { headers });
  } catch {
    return failure(502);
  }
}
