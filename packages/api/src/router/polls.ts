import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Prisma } from "@waslaeuftin/db";
import { programmeTitle } from "@waslaeuftin/api/internal/publicProgramme";
import {
  createTRPCRouter,
  publicProcedure,
} from "@waslaeuftin/api/internal/trpc";
import {
  categorizeShowingTags,
  getScheduleTimeZone,
  normalizeMovieTitle,
  screeningTickets,
} from "@waslaeuftin/core";

const id = z.int32().positive();
const ids = z.array(id).max(12);
const options = ids
  .min(1)
  .refine((values) => new Set(values).size === values.length);
const plan = z.object({
  title: z.string().trim().min(1).max(80),
  showingIds: options,
});
const key = z.object({ id: z.uuid(), version: z.int32().nonnegative() });
const hash = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");
const day = 86400000;

// Lets a vote or link prove which account its form was loaded for without
// exposing the account id. The voter secret and poll id keep it unlinkable
// across polls.
const voteIdentity = (
  accountId: string | null,
  pollId: string,
  voter: string,
) => (accountId ? hash(`${accountId}:${pollId}:${voter}`) : null);

async function screenings(db: Prisma.TransactionClient, showingIds: number[]) {
  const rows = await db.showing.findMany({
    where: { id: { in: showingIds } },
    select: {
      id: true,
      dateTime: true,
      isListed: true,
      bookingUrl: true,
      rawMovieName: true,
      showingAdditionalData: true,
      movieId: true,
      cinemaId: true,
      movie: {
        select: {
          name: true,
          tmdbMovieId: true,
          tmdbMetadata: { select: { runtime: true, genres: true } },
        },
      },
      cinema: {
        select: { country: true, name: true, city: { select: { name: true } } },
      },
    },
    orderBy: { dateTime: "asc" },
  });
  return rows.map((s) => {
    const labels = s.showingAdditionalData;
    const { tags } = normalizeMovieTitle(s.rawMovieName);
    const { prominentTags, auditorium } = categorizeShowingTags(tags, labels);
    const { availability, price } = screeningTickets(labels);
    const status =
      s.dateTime.getTime() <= Date.now()
        ? "Vergangen"
        : !s.isListed
          ? "Nicht mehr gelistet"
          : availability.includes("Ausverkauft")
            ? "Ausverkauft"
            : null;
    return {
      id: s.id,
      dateTime: s.dateTime,
      timeZone: getScheduleTimeZone(s.cinema.country),
      movie: programmeTitle(s.cinema.country, s.rawMovieName, s.movie.name),
      movieId: s.movieId,
      cinemaId: s.cinemaId,
      tmdbId: s.movie.tmdbMovieId,
      genres: s.movie.tmdbMetadata?.genres ?? null,
      tags,
      showingAdditionalData: labels,
      runtime: s.movie.tmdbMetadata?.runtime,
      venue: `${s.cinema.name} · ${s.cinema.city.name}`,
      status,
      details: [...prominentTags, auditorium, price]
        .filter(Boolean)
        .join(" · "),
      bookingUrl:
        !status && s.bookingUrl && /^https?:\/\//i.test(s.bookingUrl)
          ? s.bookingUrl
          : null,
    };
  });
}

async function expiry(db: Prisma.TransactionClient, showingIds: number[]) {
  const rows = await screenings(db, showingIds);
  const last = rows.at(-1);
  if (
    !last ||
    rows.length !== showingIds.length ||
    rows.some((s) => s.status) ||
    last.dateTime.getTime() > Date.now() + 180 * day
  )
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Bitte wähle verfügbare Vorstellungen innerhalb der nächsten 180 Tage.",
    });
  return new Date(last.dateTime.getTime() + day);
}

// Serialize votes with edits and finalization. Only organizer changes invalidate
// the form version; two friends can vote from the same snapshot.
async function lock(db: Prisma.TransactionClient, input: z.infer<typeof key>) {
  await db.$queryRaw`SELECT id FROM "CinemaPoll" WHERE id=${input.id} FOR UPDATE`;
  const poll = await db.cinemaPoll.findUnique({
    where: { id: input.id, expiresAt: { gt: new Date() } },
  });
  if (!poll) throw new TRPCError({ code: "NOT_FOUND" });
  if (poll.version !== input.version)
    throw new TRPCError({
      code: "CONFLICT",
      message: "Die Abstimmung hat sich geändert. Bitte neu laden.",
    });
  return poll;
}

const pollProcedure = publicProcedure.use(async ({ ctx, next }) => {
  const session = ctx.cinemaSessionHash
    ? await ctx.db.cinemaSession.findUnique({
        where: {
          tokenHash: ctx.cinemaSessionHash,
          expiresAt: { gt: new Date() },
          pollSync: true,
        },
        select: { accountId: true },
      })
    : null;
  return next({ ctx: { accountId: session?.accountId ?? null } });
});

const access = z.object({
  id: z.uuid(),
  voter: z.uuid(),
  owner: z.uuid().optional(),
});

export const pollsRouter = createTRPCRouter({
  mine: pollProcedure.query(async ({ ctx }) => {
    const { accountId } = ctx;
    if (!accountId) return null;
    const polls = await ctx.db.cinemaPoll.findMany({
      where: {
        expiresAt: { gt: new Date() },
        OR: [{ accountId }, { ballots: { some: { accountId } } }],
      },
      select: {
        id: true,
        title: true,
        accountId: true,
        chosenId: true,
        expiresAt: true,
      },
      orderBy: { expiresAt: "asc" },
    });
    return polls.map(({ accountId: owner, ...poll }) => ({
      ...poll,
      organizer: owner === accountId,
    }));
  }),
  link: pollProcedure
    .input(
      access.extend({
        keep: z.enum(["local", "account"]).optional(),
        identity: z.string().max(64).nullish(),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const { accountId } = ctx;
        if (!accountId) throw new TRPCError({ code: "UNAUTHORIZED" });
        if (input.identity !== voteIdentity(accountId, input.id, input.voter))
          throw new TRPCError({
            code: "CONFLICT",
            message: "Die Abstimmung hat sich geändert. Bitte neu laden.",
          });
        await tx.$queryRaw`SELECT id FROM "CinemaPoll" WHERE id=${input.id} FOR UPDATE`;
        const poll = await tx.cinemaPoll.findUnique({
          where: { id: input.id, expiresAt: { gt: new Date() } },
          include: { ballots: true },
        });
        if (!poll) throw new TRPCError({ code: "NOT_FOUND" });
        const owner =
          !poll.accountId &&
          input.owner &&
          hash(input.owner) === poll.ownerHash;
        const linked = poll.ballots.find((b) => b.accountId === accountId);
        const local = poll.ballots.find(
          (b) => !b.accountId && b.voterHash === hash(input.voter),
        );
        if (input.keep) {
          if (!linked || !local)
            throw new TRPCError({
              code: "CONFLICT",
              message: "Stimmen haben sich geändert. Bitte neu laden.",
            });
          const discard = input.keep === "local" ? linked : local;
          await tx.cinemaBallot.delete({
            where: {
              pollId_voterHash: {
                pollId: poll.id,
                voterHash: discard.voterHash,
              },
            },
          });
          if (input.keep === "account") return;
        }
        const ballot = !linked || input.keep === "local" ? local : undefined;
        if (!owner && !ballot)
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Keine eigene Abstimmung oder Stimme zum Verbinden.",
          });
        if (owner && !input.keep)
          await tx.cinemaPoll.update({
            where: { id: poll.id },
            data: { accountId },
          });
        if (ballot)
          await tx.cinemaBallot.update({
            where: {
              pollId_voterHash: {
                pollId: poll.id,
                voterHash: ballot.voterHash,
              },
            },
            data: { accountId, voterHash: hash(randomUUID()) },
          });
      }),
    ),
  preview: publicProcedure
    .input(options)
    .query(({ ctx, input }) => screenings(ctx.db, input)),
  create: pollProcedure.input(plan).mutation(async ({ ctx, input }) => {
    const owner = randomUUID();
    const expiresAt = await expiry(ctx.db, input.showingIds);
    const poll = await ctx.db.cinemaPoll.create({
      data: {
        ...input,
        accountId: ctx.accountId,
        ownerHash: hash(owner),
        expiresAt,
      },
      select: { id: true },
    });
    return { ...poll, owner: ctx.accountId ? null : owner };
  }),
  read: pollProcedure.input(access).query(async ({ ctx, input }) => {
    const poll = await ctx.db.cinemaPoll.findUnique({
      where: { id: input.id, expiresAt: { gt: new Date() } },
      include: { ballots: true },
    });
    if (!poll) throw new TRPCError({ code: "NOT_FOUND" });
    const rows = await screenings(ctx.db, poll.showingIds);
    const voter = hash(input.voter);
    const { ballots } = poll;
    const linked = ctx.accountId
      ? ballots.find((b) => b.accountId === ctx.accountId)
      : undefined;
    const local = ballots.find((b) => !b.accountId && b.voterHash === voter);
    const mine = linked ?? local;
    const ownerLink = !!input.owner && hash(input.owner) === poll.ownerHash;
    const accountOwner = !!ctx.accountId && ctx.accountId === poll.accountId;
    const active = rows.filter((s) => !s.status).map((s) => s.id);
    // A current favorite doubles as consent. Never expose individual picks
    // or their totals, even to the organizer.
    const ready =
      !poll.chosenId &&
      ballots.length >= 2 &&
      ballots.every(
        (b) =>
          b.favoriteId !== null &&
          active.includes(b.favoriteId) &&
          active.every(
            (i) => b.yes.includes(i) || b.maybe.includes(i) || b.no.includes(i),
          ),
      );
    const suggestion = ready
      ? active
          .filter((i) => ballots.every((b) => !b.no.includes(i)))
          .map((i) => ({
            id: i,
            yes: ballots.filter((b) => b.yes.includes(i)).length,
            favorites: ballots.filter((b) => b.favoriteId === i).length,
          }))
          .sort((a, b) => b.yes - a.yes || b.favorites - a.favorites)[0]
      : null;
    return {
      suggestionId: suggestion?.id ?? null,
      favoriteId: mine?.favoriteId ?? null,
      pollSync: !!ctx.accountId,
      identity: voteIdentity(ctx.accountId, poll.id, input.voter),
      linkedVote: !!linked,
      duplicateName: linked && local ? local.name : null,
      accountOwner,
      ownerLink,
      canLink:
        !!ctx.accountId &&
        ((ownerLink && !poll.accountId) || (!!mine && !linked)),
      title: poll.title,
      version: poll.version,
      chosenId: poll.chosenId,
      expiresAt: poll.expiresAt,
      organizer: ownerLink || accountOwner,
      rows,
      missing: poll.showingIds.filter((i) => !rows.some((s) => s.id === i)),
      ballots: poll.ballots.map(({ name, yes, maybe, no, voterHash }) => ({
        name,
        yes,
        maybe,
        no,
        mine: voterHash === mine?.voterHash,
      })),
    };
  }),
  vote: pollProcedure
    .input(
      key.extend({
        voter: z.uuid(),
        linkedVote: z.boolean().optional(),
        identity: z.string().max(64).nullish(),
        name: z.string().trim().min(1).max(40),
        yes: ids,
        maybe: ids,
        no: ids,
        favoriteId: id.nullish(),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const poll = await lock(tx, input);
        if (poll.chosenId)
          throw new TRPCError({
            code: "CONFLICT",
            message: "Der Termin steht bereits fest.",
          });
        const { yes, maybe, no, name } = input;
        const all = [...yes, ...maybe, ...no];
        const active = (await screenings(tx, poll.showingIds)).filter(
          (s) => !s.status,
        );
        if (
          !active.length ||
          all.length !== active.length ||
          new Set(all).size !== all.length ||
          active.some((s) => !all.includes(s.id))
        )
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Bitte stimme über alle verfügbaren Termine ab.",
          });
        const linked = ctx.accountId
          ? await tx.cinemaBallot.findUnique({
              where: {
                accountId_pollId: { accountId: ctx.accountId, pollId: poll.id },
              },
            })
          : null;
        // The session cookie can change in another tab after the form loaded.
        // A missing identity counts as anonymous.
        if (
          (input.identity ?? null) !==
            voteIdentity(ctx.accountId, poll.id, input.voter) ||
          (input.linkedVote !== undefined && input.linkedVote !== !!linked)
        )
          throw new TRPCError({
            code: "CONFLICT",
            message: "Deine Stimme hat sich geändert. Bitte neu laden.",
          });
        const where = {
          pollId: poll.id,
          voterHash: linked?.voterHash ?? hash(input.voter),
        };
        const favoriteId = input.favoriteId ?? null;
        if (
          favoriteId !== null &&
          !yes.includes(favoriteId) &&
          !maybe.includes(favoriteId)
        )
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Wähle einen passenden Termin als Favoriten.",
          });
        const data = { yes, maybe, no, name, favoriteId };
        const changed = await tx.cinemaBallot.updateMany({ where, data });
        if (!changed.count) {
          if (
            (await tx.cinemaBallot.count({ where: { pollId: poll.id } })) >= 100
          )
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Diese Abstimmung ist voll.",
            });
          await tx.cinemaBallot.create({
            data: {
              ...where,
              ...data,
              accountId: ctx.accountId,
              voterHash: ctx.accountId ? hash(randomUUID()) : where.voterHash,
            },
          });
        }
      }),
    ),
  manage: pollProcedure
    .input(
      key.extend({
        owner: z.uuid().optional(),
        action: z.discriminatedUnion("kind", [
          plan.extend({ kind: z.literal("edit") }),
          z.object({ kind: z.literal("choose"), showingId: id }),
          z.object({ kind: z.literal("reopen") }),
        ]),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const poll = await lock(tx, input);
        if (
          (!input.owner || hash(input.owner) !== poll.ownerHash) &&
          (!ctx.accountId || ctx.accountId !== poll.accountId)
        )
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Ungültiger Verwaltungslink.",
          });
        const action = input.action;
        if (
          action.kind === "choose" &&
          !poll.showingIds.includes(action.showingId)
        )
          throw new TRPCError({ code: "BAD_REQUEST" });
        const showingIds =
          action.kind === "edit" ? action.showingIds : poll.showingIds;
        const chosenId = action.kind === "choose" ? action.showingId : null;
        const expiresAt =
          action.kind === "reopen"
            ? new Date(
                Math.max(
                  poll.expiresAt.getTime(),
                  ...(await screenings(tx, showingIds)).map(
                    (s) => s.dateTime.getTime() + day,
                  ),
                ),
              )
            : await expiry(tx, chosenId ? [chosenId] : showingIds);
        if (action.kind === "edit") {
          // Removed dates must not recover old votes if later added again.
          await tx.$executeRaw`UPDATE "CinemaBallot" SET
        "favoriteId"=NULL,
        yes=ARRAY(SELECT unnest(yes) INTERSECT SELECT unnest(${showingIds}::int[])),
        maybe=ARRAY(SELECT unnest(maybe) INTERSECT SELECT unnest(${showingIds}::int[])),
        no=ARRAY(SELECT unnest(no) INTERSECT SELECT unnest(${showingIds}::int[])) WHERE "pollId"=${poll.id}`;
        }
        if (chosenId)
          await tx.cinemaBallot.updateMany({
            where: { pollId: poll.id },
            data: { favoriteId: null },
          });
        await tx.cinemaPoll.update({
          where: { id: poll.id },
          data: {
            title: action.kind === "edit" ? action.title : poll.title,
            showingIds,
            chosenId,
            expiresAt,
            version: { increment: 1 },
          },
        });
      }),
    ),
});
