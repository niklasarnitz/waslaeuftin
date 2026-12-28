import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { z } from "zod";

import { db } from "@waslaeuftin/db/client";
import { env } from "@waslaeuftin/env";
import {
  mergePreferences,
  preferenceChange,
} from "@waslaeuftin/helpers/accountPreferences";
import { accountSearch, searchKey } from "@waslaeuftin/helpers/savedSearch";
import { movieLabel } from "@waslaeuftin/helpers/seo";

const purpose = z.enum(["register", "login", "delete", "backup", "recover"]);
const recoveryCode = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^[0-9a-f]{40}$/));
const credentialResponse = z.object({
  id: z.string().min(1).max(2048),
  rawId: z.string(),
  type: z.literal("public-key"),
  clientExtensionResults: z.object({}),
});
const registration = credentialResponse.extend({
  response: z.object({
    clientDataJSON: z.string(),
    attestationObject: z.string(),
  }),
});
const input = z.union([
  z.object({
    action: z.literal("options"),
    purpose,
    code: recoveryCode.optional(),
    accountId: z.uuid().nullish(),
  }),
  z.object({
    action: z.literal("verify"),
    purpose: z.literal("register"),
    response: registration,
  }),
  z.object({
    action: z.literal("verify"),
    purpose: z.literal("recover"),
    code: recoveryCode,
    response: registration,
  }),
  z.object({
    action: z.literal("verify"),
    purpose: z.enum(["login", "delete", "backup"]),
    response: credentialResponse.extend({
      response: z.object({
        clientDataJSON: z.string(),
        authenticatorData: z.string(),
        signature: z.string(),
        userHandle: z.string().optional(),
      }),
    }),
  }),
  z.object({
    action: z.literal("sync"),
    accountId: z.uuid(),
    add: z.array(z.int32().positive()).max(5000),
    remove: z.array(z.int32().positive()).max(5000),
  }),
  z.object({
    action: z.literal("searches"),
    accountId: z.uuid(),
    add: z.array(accountSearch).max(10),
    // Offline edits can remove more searches than fit in one list.
    remove: z.array(z.uuid()).max(1000),
  }),
  z.object({
    action: z.literal("preferences"),
    accountId: z.uuid(),
    change: preferenceChange,
  }),
  z.object({
    action: z.literal("polls"),
    accountId: z.uuid(),
    enabled: z.boolean(),
  }),
  z.object({ action: z.literal("status") }),
  z.object({ action: z.literal("logout") }),
]);
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const lifetime = 30 * 86400;

export async function POST(request: NextRequest) {
  const origin = env.PASSKEY_ORIGIN;
  if (
    !origin ||
    request.headers.get("origin") !== origin ||
    request.headers.get("content-type") !== "application/json"
  )
    return reply(null, 403);
  if (Number(request.headers.get("content-length")) > 131072)
    return reply(null, 413);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply(null, 400);
  const body = parsed.data;
  const rpID = new URL(origin).hostname;
  const secure = origin.startsWith("https:");
  const cookie = {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
  } as const;
  const prefix = secure ? "__Host-kino-" : "kino-";
  const sessionKey = `${prefix}session`;
  const challengeKey = `${prefix}challenge`;
  const token = request.cookies.get(sessionKey)?.value;
  const session = token
    ? await db.cinemaSession.findUnique({
        where: { tokenHash: hash(token), expiresAt: { gt: new Date() } },
        include: { account: true },
      })
    : null;
  const account = session?.account;
  if (body.action === "status")
    return reply({
      accountId: account?.id ?? null,
      pollSync: session?.pollSync ?? false,
      hasRecovery: !!account?.recoveryHash,
      count: account?.movieIds.length ?? 0,
    });
  if (body.action === "logout") {
    if (session)
      await db.cinemaSession.deleteMany({
        where: { tokenHash: session.tokenHash },
      });
    const result = reply({ accountId: null });
    result.cookies.set(sessionKey, "", { ...cookie, maxAge: 0 });
    return result;
  }
  if (body.action === "polls") {
    if (!session || session.accountId !== body.accountId)
      return reply(null, 401);
    const updated = await db.cinemaSession.updateMany({
      where: { tokenHash: session.tokenHash, expiresAt: { gt: new Date() } },
      data: { pollSync: body.enabled },
    });
    return updated.count ? reply({ pollSync: body.enabled }) : reply(null, 401);
  }
  if (
    body.action === "sync" ||
    body.action === "preferences" ||
    body.action === "searches"
  ) {
    if (!session || !account || account.id !== body.accountId)
      return reply(null, 401);
    const removed = new Set(body.action === "sync" ? body.remove : []);
    if (body.action === "sync" && body.add.some((id) => removed.has(id)))
      return reply(null, 400);
    // Serialize edits across devices and recheck the session after taking the lock.
    const snapshot = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CinemaAccount" WHERE id=${account.id} FOR UPDATE`;
      const current = await tx.cinemaAccount.findUnique({
        where: {
          id: account.id,
          sessions: {
            some: {
              tokenHash: session.tokenHash,
              expiresAt: { gt: new Date() },
            },
          },
        },
      });
      if (!current) return undefined;
      if (body.action === "searches") {
        const stored = accountSearch
          .array()
          .max(10)
          .parse(current.searches ?? []);
        const searches = stored.filter((s) => !body.remove.includes(s.id));
        for (const search of body.add) {
          if (
            !searches.some(
              (s) => s.id === search.id || searchKey(s) === searchKey(search),
            )
          )
            searches.push(search);
        }
        if (searches.length > 10) return null;
        if (!isDeepStrictEqual(stored, searches))
          await tx.cinemaAccount.update({
            where: { id: account.id },
            data: { searches },
          });
        const cinemas = await tx.cinema.findMany({
          where: { id: { in: searches.flatMap((s) => s.cinemaIds) } },
          select: { id: true, name: true },
        });
        const names = new Map(cinemas.map((c) => [c.id, c.name]));
        return searches.map((s) => ({
          ...s,
          cinemas: s.cinemaIds.map((id) => names.get(id) ?? `Kino ${id}`),
        }));
      }
      if (body.action === "preferences") {
        let preferences;
        try {
          preferences = mergePreferences(current.preferences, body.change);
        } catch (error) {
          if (error instanceof z.ZodError) return null;
          throw error;
        }
        if (!isDeepStrictEqual(current.preferences, preferences))
          await tx.cinemaAccount.update({
            where: { id: account.id },
            data: { preferences },
          });
        return preferences;
      }
      const ids = [
        ...new Set([
          ...current.movieIds.filter((id) => !removed.has(id)),
          ...body.add,
        ]),
      ];
      if (ids.length > 5000) return null;
      const rows = await tx.movie.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          tmdbMovieId: true,
          coverUrl: true,
          tmdbMetadata: { select: { releaseDate: true } },
        },
      });
      const byId = new Map(rows.map((m) => [m.id, m]));
      // A missing catalogue record isn't an instruction to delete a movie
      // from a browser or its linked Trackerr list.
      const unavailable = current.movieIds.filter(
        (id) => !removed.has(id) && !byId.has(id),
      );
      const retained = new Set(unavailable);
      const movieIds = ids.filter((id) => byId.has(id) || retained.has(id));
      if (body.add.length || body.remove.length)
        await tx.cinemaAccount.update({
          where: { id: account.id },
          data: { movieIds },
        });
      const movies = movieIds
        .filter((id) => byId.has(id))
        .map((movieId) => {
          const m = byId.get(movieId)!;
          return {
            movieId,
            tmdbId: m.tmdbMovieId,
            name: movieLabel(m),
            coverUrl: m.coverUrl,
          };
        });
      return { movies, unavailable };
    });
    if (snapshot === undefined) return reply(null, 401);
    return snapshot ? reply(snapshot) : reply(null, 413);
  }
  if ((body.purpose === "delete" || body.purpose === "backup") !== !!account)
    return reply(null, 409);
  const scope = session
    ? `${body.purpose}:${session.tokenHash}`
    : body.purpose === "recover"
      ? `recover:${hash(body.code ?? "")}`
      : body.purpose;
  if (body.action === "options") {
    if (account && body.accountId !== account.id) return reply(null, 409);
    if (
      body.purpose === "recover" &&
      (!body.code ||
        !(await db.cinemaAccount.findUnique({
          where: { recoveryHash: hash(body.code) },
          select: { id: true },
        })))
    )
      return reply(null, 401);
    const options =
      body.purpose === "register" || body.purpose === "recover"
        ? await generateRegistrationOptions({
            rpID,
            rpName: "wasläuft.in",
            userName: `Kino ${randomBytes(4).toString("hex")}`,
            authenticatorSelection: {
              residentKey: "required",
              userVerification: "required",
            },
          })
        : await generateAuthenticationOptions({
            rpID,
            userVerification: "required",
          });
    const nonce = randomBytes(32).toString("base64url");
    const expired = { expiresAt: { lte: new Date() } };
    await db.$transaction([
      db.passkeyChallenge.deleteMany({ where: expired }),
      db.cinemaSession.deleteMany({ where: expired }),
      db.passkeyChallenge.create({
        data: {
          tokenHash: hash(nonce),
          purpose: scope,
          challenge: options.challenge,
          expiresAt: new Date(Date.now() + 120000),
        },
      }),
    ]);
    const result = reply(options);
    result.cookies.set(challengeKey, nonce, { ...cookie, maxAge: 120 });
    return result;
  }
  const nonce = request.cookies.get(challengeKey)?.value;
  if (!nonce) return reply(null, 401);
  // Consume before verification, including failed attempts and concurrent replays.
  const [challenge] = await db.$queryRaw<
    { challenge: string }[]
  >`DELETE FROM "PasskeyChallenge" WHERE "tokenHash"=${hash(nonce)} AND purpose=${scope} AND "expiresAt">NOW() RETURNING challenge`;
  if (!challenge) return reply(null, 401);
  const expected = {
    expectedOrigin: origin,
    expectedRPID: rpID,
    expectedChallenge: challenge.challenge,
    requireUserVerification: true,
  };
  const secret = randomBytes(32).toString("base64url");
  const sessions = {
    create: {
      tokenHash: hash(secret),
      expiresAt: new Date(Date.now() + lifetime * 1000),
    },
  };
  let accountId: string;
  let count = 0;
  let hasRecovery = false;
  let code: string | undefined;
  if (body.purpose === "register" || body.purpose === "recover") {
    const verified = await verifyRegistrationResponse({
      ...expected,
      response: body.response,
    }).catch(() => null);
    if (!verified?.verified) return reply(null, 401);
    const { credential } = verified.registrationInfo;
    const data = {
      credentialId: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
    };
    if (body.purpose === "recover") {
      const recoveryHash = hash(body.code);
      // A concurrent redemption or rotation invalidates this code. Keep the
      // watchlist, but revoke every old login in the same transaction.
      const recovered = await db.$transaction(async (tx) => {
        const changed = await tx.cinemaAccount.updateManyAndReturn({
          where: { recoveryHash },
          data: { ...data, recoveryHash: null },
          select: { id: true, movieIds: true },
        });
        const user = changed[0];
        if (!user) return null;
        await tx.cinemaSession.deleteMany({ where: { accountId: user.id } });
        await tx.cinemaSession.create({
          data: { accountId: user.id, ...sessions.create },
        });
        return user;
      });
      if (!recovered) return reply(null, 401);
      accountId = recovered.id;
      count = recovered.movieIds.length;
    } else {
      const created = await db.cinemaAccount.create({
        data: { ...data, movieIds: [], sessions },
      });
      accountId = created.id;
    }
  } else {
    const user = await db.cinemaAccount.findUnique({
      where: { credentialId: body.response.id },
    });
    if (!user || (account && account.id !== user.id)) return reply(null, 401);
    const verified = await verifyAuthenticationResponse({
      ...expected,
      response: body.response,
      credential: {
        id: user.credentialId,
        publicKey: user.publicKey,
        counter: Number(user.counter),
      },
    }).catch(() => null);
    if (!verified?.verified) return reply(null, 401);
    if (body.purpose === "delete") {
      await db.cinemaAccount.delete({
        where: { id: user.id, credentialId: user.credentialId },
      });
      const result = reply({ accountId: null });
      result.cookies.set(sessionKey, "", { ...cookie, maxAge: 0 });
      return result;
    }
    if (body.purpose === "backup") code = randomBytes(20).toString("hex");
    await db.cinemaAccount.update({
      where: {
        id: user.id,
        counter: user.counter,
        credentialId: user.credentialId,
      },
      data: {
        counter: verified.authenticationInfo.newCounter,
        ...(code ? { recoveryHash: hash(code) } : { sessions }),
      },
    });
    hasRecovery = !!code || !!user.recoveryHash;
    accountId = user.id;
    count = user.movieIds.length;
  }
  const result = reply({
    accountId,
    count,
    hasRecovery,
    pollSync: session?.pollSync ?? false,
    code: code?.match(/.{5}/g)?.join("-"),
  });
  if (!code)
    result.cookies.set(sessionKey, secret, { ...cookie, maxAge: lifetime });
  result.cookies.set(challengeKey, "", { ...cookie, maxAge: 0 });
  return result;
}
