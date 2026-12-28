import { rejects } from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";

const url = process.env.POLL_TEST_DATABASE_URL;
test.skipIf(!url)(
  "friends revise independent votes; only the organizer can edit and close a poll",
  async () => {
    if (
      !url ||
      url !== process.env.DATABASE_URL ||
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname) ||
      !new URL(url).pathname.startsWith("/reminder_test_")
    )
      throw new Error("Use a disposable local reminder_test_* database");
    const { db } = await import("@waslaeuftin/db/client");
    const { pollsRouter } =
      await import("@waslaeuftin/api/internal/router/polls");
    const caller = pollsRouter.createCaller({ db, headers: new Headers() });
    const slug = randomUUID();
    const city = await db.city.create({
      data: { name: "Test", slug, country: "GERMANY" },
    });
    try {
      const cinema = await db.cinema.create({
        data: { slug, name: "Test", cityId: city.id, country: "GERMANY" },
      });
      const movie = await db.movie.create({
        data: { canonicalKey: slug, name: "Test", normalizedTitle: slug },
      });
      const rows = await db.showing.createManyAndReturn({
        data: [1, 2, 3].map((hour) => ({
          movieId: movie.id,
          cinemaId: cinema.id,
          rawMovieName: "Test",
          dateTime: new Date(Date.now() + hour * 3600000),
        })),
      });
      const [a, b, c] = rows.map((s) => s.id) as [number, number, number];
      const { id, owner } = await caller.create({
        title: slug,
        showingIds: [a, b],
      });
      if (!owner) throw new Error("Missing anonymous management link");
      const voter = randomUUID();
      const ballot = {
        id,
        voter,
        name: "Alex",
        yes: [a],
        maybe: [b],
        no: [],
        version: 0,
      };
      const sam = {
        ...ballot,
        voter: randomUUID(),
        name: "Sam",
        favoriteId: b,
      };
      await Promise.all([caller.vote(ballot), caller.vote(sam)]);
      const initial = await caller.read({ id, voter, owner });
      expect(initial.suggestionId).toBeNull();
      expect(initial.favoriteId).toBeNull();
      expect(initial.ballots.find((v) => !v.mine)).not.toHaveProperty(
        "favoriteId",
      );
      await rejects(caller.vote({ ...ballot, favoriteId: c }), {
        code: "BAD_REQUEST",
      });
      await caller.vote({ ...ballot, favoriteId: b });
      expect((await caller.read({ id, voter })).suggestionId).toBe(a);
      await caller.vote({ ...sam, yes: [b], maybe: [a] });
      expect((await caller.read({ id, voter })).suggestionId).toBe(b);
      await caller.vote({
        ...sam,
        yes: [a],
        maybe: [],
        no: [b],
        favoriteId: a,
      });
      await caller.vote({
        ...ballot,
        yes: [b],
        maybe: [],
        no: [a],
        favoriteId: b,
      });
      expect((await caller.read({ id, voter })).suggestionId).toBeNull();
      await caller.vote(sam);
      expect((await caller.read({ id, voter })).suggestionId).toBe(b);
      await caller.vote({ ...ballot, yes: [b], maybe: [], no: [a] });
      const poll = await caller.read({ id, voter });
      expect(poll.suggestionId).toBeNull();
      expect(poll.favoriteId).toBeNull();
      expect(poll.organizer).toBe(false);
      expect(poll.ballots).toHaveLength(2);
      expect(poll.ballots.find((b) => b.mine)).toEqual({
        name: "Alex",
        mine: true,
        yes: [b],
        maybe: [],
        no: [a],
      });
      expect(JSON.stringify(poll)).not.toContain(owner);
      const choose = {
        id,
        owner,
        version: 0,
        action: { kind: "choose" as const, showingId: a },
      };
      await rejects(caller.manage({ ...choose, owner: voter }), {
        code: "FORBIDDEN",
      });
      await rejects(
        caller.manage({ ...choose, action: { kind: "choose", showingId: c } }),
        { code: "BAD_REQUEST" },
      );
      await caller.manage({
        ...choose,
        action: { kind: "edit", title: slug, showingIds: [b, c] },
      });
      expect(
        (await caller.read({ id, voter: sam.voter })).favoriteId,
      ).toBeNull();
      expect(
        (await caller.read({ id, voter })).ballots.find((b) => b.mine)?.no,
      ).toEqual([]);
      await rejects(caller.vote(ballot), {
        code: "CONFLICT",
      });
      await db.showing.update({ where: { id: c }, data: { isListed: false } });
      await rejects(
        caller.manage({
          ...choose,
          version: 1,
          action: { kind: "choose", showingId: c },
        }),
        { code: "BAD_REQUEST" },
      );
      await caller.manage({
        ...choose,
        version: 1,
        action: { kind: "choose", showingId: b },
      });
      await rejects(
        caller.vote({ ...ballot, version: 2, yes: [b], maybe: [] }),
        { code: "CONFLICT" },
      );
      const sessions = [randomUUID(), randomUUID()];
      await db.cinemaAccount.create({
        data: {
          credentialId: slug,
          publicKey: new Uint8Array(),
          counter: 0,
          movieIds: [],
          sessions: {
            create: sessions.map((tokenHash) => ({
              tokenHash,
              expiresAt: new Date(Date.now() + 60000),
              pollSync: true,
            })),
          },
        },
      });
      const device = (index: number) =>
        pollsRouter.createCaller({
          db,
          headers: new Headers(),
          cinemaSessionHash: sessions[index],
        });
      const first = device(0),
        second = device(1);
      expect(await first.mine()).toEqual([]);
      await rejects(first.link({ id, voter: randomUUID() }), {
        code: "FORBIDDEN",
      });
      await first.link({ id, voter, owner });
      expect(await second.mine()).toMatchObject([{ id, organizer: true }]);
      const elsewhere = await second.read({ id, voter: randomUUID() });
      expect(elsewhere.linkedVote).toBe(true);
      expect(elsewhere.ownerLink).toBe(false);
      expect(
        (await caller.read({ id, voter })).ballots.some((b) => b.mine),
      ).toBe(false);
      await second.manage({ id, version: 2, action: { kind: "reopen" } });
      const synced = await first.create({ title: slug, showingIds: [a, b] });
      expect(synced.owner).toBeNull();
      await first.vote({ ...ballot, id: synced.id, favoriteId: a });
      await second.vote({
        ...ballot,
        id: synced.id,
        voter: randomUUID(),
        linkedVote: true,
        favoriteId: b,
      });
      const shared = await caller.read({ id: synced.id, voter });
      expect(shared.ballots).toHaveLength(1);
      expect(shared.favoriteId).toBeNull();
      expect(shared.organizer).toBe(false);
      expect((await first.read({ id: synced.id, voter })).favoriteId).toBe(b);
      const deviceVote = { ...sam, id: synced.id, favoriteId: a };
      const access = { id: synced.id, voter: sam.voter };
      await caller.vote(deviceVote);
      expect((await second.read(access)).duplicateName).toBe("Sam");
      await rejects(
        second.link({ ...access, voter: randomUUID(), keep: "local" }),
        { code: "CONFLICT" },
      );
      await rejects(caller.link({ ...access, keep: "account" }), {
        code: "UNAUTHORIZED",
      });
      expect((await second.read(access)).ballots).toHaveLength(2);
      await second.link({ ...access, keep: "account" });
      expect((await first.read(access)).ballots.map((b) => b.name)).toEqual([
        "Alex",
      ]);
      await caller.vote(deviceVote);
      await second.link({ ...access, keep: "local" });
      expect((await first.read(access)).ballots.map((b) => b.name)).toEqual([
        "Sam",
      ]);
      expect((await first.read(access)).favoriteId).toBe(a);
      expect((await caller.read(access)).ballots[0]?.mine).toBe(false);
      await db.cinemaPoll.update({
        where: { id },
        data: { expiresAt: new Date(0) },
      });
      await rejects(caller.read({ id, voter }), {
        code: "NOT_FOUND",
      });
      await db.cinemaPoll.delete({ where: { id } });
      expect(await db.cinemaBallot.count({ where: { pollId: id } })).toBe(0);
    } finally {
      await db.cinemaAccount.deleteMany({ where: { credentialId: slug } });
      await db.cinemaPoll.deleteMany({ where: { title: slug } });
      await db.showing.deleteMany({ where: { cinema: { cityId: city.id } } });
      await db.movie.deleteMany({ where: { canonicalKey: slug } });
      await db.cinema.deleteMany({ where: { cityId: city.id } });
      await db.city.delete({ where: { id: city.id } });
    }
  },
);
