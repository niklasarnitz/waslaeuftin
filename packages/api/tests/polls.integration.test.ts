import { rejects } from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";

const url = process.env.POLL_TEST_DATABASE_URL;
async function connect() {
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
  return { db, pollsRouter };
}

test.skipIf(!url)(
  "friends revise independent votes; only the organizer can edit and close a poll",
  async () => {
    const { db, pollsRouter } = await connect();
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
      const stranger = { id, voter: randomUUID() };
      await rejects(
        first.link({
          ...stranger,
          identity: (await first.read(stranger)).identity,
        }),
        { code: "FORBIDDEN" },
      );
      const { identity: loaded } = await first.read({ id, voter });
      await first.link({ id, voter, owner, identity: loaded });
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
      const { identity } = await first.read({ id: synced.id, voter });
      await first.vote({ ...ballot, id: synced.id, identity, favoriteId: a });
      const secondVoter = randomUUID();
      await second.vote({
        ...ballot,
        id: synced.id,
        voter: secondVoter,
        identity: (await second.read({ id: synced.id, voter: secondVoter }))
          .identity,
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
      const duplicate = await second.read(access);
      expect(duplicate.duplicateName).toBe("Sam");
      const linkForm = { ...access, identity: duplicate.identity };
      const other = { ...access, voter: randomUUID() };
      await rejects(
        second.link({
          ...other,
          identity: (await second.read(other)).identity,
          keep: "local",
        }),
        { code: "CONFLICT" },
      );
      await rejects(caller.link({ ...access, keep: "account" }), {
        code: "UNAUTHORIZED",
      });
      expect((await second.read(access)).ballots).toHaveLength(2);
      await second.link({ ...linkForm, keep: "account" });
      expect((await first.read(access)).ballots.map((b) => b.name)).toEqual([
        "Alex",
      ]);
      await caller.vote(deviceVote);
      await second.link({ ...linkForm, keep: "local" });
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

test.skipIf(!url)(
  "a stale form cannot vote or link after its browser switched account",
  async () => {
    const { db, pollsRouter } = await connect();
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
      const { id: showing } = await db.showing.create({
        data: {
          movieId: movie.id,
          cinemaId: cinema.id,
          rawMovieName: "Test",
          dateTime: new Date(Date.now() + 3600000),
        },
      });
      const signIn = async (name: string) => {
        const sessions = [randomUUID(), randomUUID()];
        const account = await db.cinemaAccount.create({
          data: {
            credentialId: `${slug}-${name}`,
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
        const [tab, otherDevice] = sessions.map((cinemaSessionHash) =>
          pollsRouter.createCaller({
            db,
            headers: new Headers(),
            cinemaSessionHash,
          }),
        );
        if (!tab || !otherDevice) throw new Error("Missing session");
        return { tab, otherDevice, secrets: [account.id, ...sessions] };
      };
      const anonymous = pollsRouter.createCaller({
        db,
        headers: new Headers(),
      });
      const a = await signIn("a");
      const b = await signIn("b");
      const { id, owner } = await anonymous.create({
        title: slug,
        showingIds: [showing],
      });
      if (!owner) throw new Error("Missing anonymous management link");
      // Every tab of one browser shares the voter secret and session cookie.
      const access = { id, voter: randomUUID() };
      type Caller = typeof anonymous;
      const load = async (caller: Caller, name: string) => {
        const { identity, linkedVote, version } = await caller.read(access);
        return {
          ...access,
          identity,
          linkedVote,
          version,
          name,
          yes: [showing],
          maybe: [],
          no: [],
        };
      };
      const stored = () =>
        db.cinemaBallot.findMany({
          where: { pollId: id },
          orderBy: { voterHash: "asc" },
        });
      const rejected = async (
        caller: Caller,
        form: Awaited<ReturnType<typeof load>>,
      ) => {
        const before = await stored();
        await rejects(caller.vote(form), { code: "CONFLICT" });
        expect(await stored()).toEqual(before);
      };

      // Nobody has voted, so linkedVote is false for every identity.
      const guest = await load(anonymous, "Guest");
      const first = await load(a.tab, "A");
      // The browser is now signed in as B. Older clients send no identity.
      const rejectedLink = async (form: {
        owner?: string;
        keep?: "local" | "account";
      }) => {
        const before = await b.tab.read(access);
        for (const identity of [first.identity, undefined])
          await rejects(b.tab.link({ ...access, ...form, identity }), {
            code: "CONFLICT",
          });
        expect(await b.tab.read(access)).toEqual(before);
      };
      await rejectedLink({ owner });
      await rejected(b.tab, first);
      await rejected(a.tab, guest);
      await rejected(anonymous, first);
      // A form without an identity counts as anonymous.
      await rejected(a.tab, { ...first, identity: null });

      await a.tab.vote(first);
      await anonymous.vote(guest);
      await rejectedLink({});
      const { identity } = await b.tab.read(access);
      await b.tab.link({ ...access, owner, identity });
      expect(await b.tab.read(access)).toMatchObject({
        accountOwner: true,
        linkedVote: true,
      });
      await b.tab.vote(await load(b.tab, "B"));
      await anonymous.vote(guest);
      expect((await stored()).map((v) => v.name).sort()).toEqual([
        "A",
        "B",
        "Guest",
      ]);

      // Both accounts have voted, so linkedVote is true for both.
      await rejectedLink({ keep: "local" });
      await rejectedLink({ keep: "account" });
      const second = await load(a.tab, "A again");
      await rejected(b.tab, second);
      await rejected(anonymous, { ...second, linkedVote: false });
      await rejected(a.tab, await load(anonymous, "Guest again"));

      // The identity follows the account, not one session.
      await a.otherDevice.vote(second);
      await anonymous.vote(await load(anonymous, "Guest again"));
      const { identity: _, ...older } = await load(anonymous, "Older client");
      await anonymous.vote(older);
      expect((await stored()).map((v) => v.name).sort()).toEqual([
        "A again",
        "B",
        "Older client",
      ]);

      const seen = await a.tab.read(access);
      expect(guest.identity).toBeNull();
      expect(seen.identity).toBeString();
      for (const secret of [...a.secrets, ...b.secrets])
        expect(JSON.stringify(seen)).not.toContain(secret);
      // Friends cannot see it, and it does not track an account across polls.
      expect(
        JSON.stringify(await b.tab.read({ id, voter: randomUUID() })),
      ).not.toContain(String(seen.identity));
      const other = await a.tab.create({ title: slug, showingIds: [showing] });
      expect((await a.tab.read({ ...access, id: other.id })).identity).not.toBe(
        seen.identity,
      );
    } finally {
      await db.cinemaAccount.deleteMany({
        where: { credentialId: { startsWith: slug } },
      });
      await db.cinemaPoll.deleteMany({ where: { title: slug } });
      await db.showing.deleteMany({ where: { cinema: { cityId: city.id } } });
      await db.movie.deleteMany({ where: { canonicalKey: slug } });
      await db.cinema.deleteMany({ where: { cityId: city.id } });
      await db.city.delete({ where: { id: city.id } });
    }
  },
);
