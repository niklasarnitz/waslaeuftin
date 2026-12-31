import { expect, test } from "bun:test";

const url = process.env.PROGRAMME_TEST_DATABASE_URL;
test.skipIf(!url)(
  "a moved UK session replaces only its old slot across incomplete days",
  async () => {
    if (
      !url ||
      url !== process.env.DATABASE_URL ||
      !["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
      !new URL(url).pathname.includes("_test_")
    )
      throw new Error("Use a disposable local test database");
    const { db } = await import("@waslaeuftin/db/client");
    const { reconcileProgramme } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
    const rollback = new Error("rollback test fixtures");
    try {
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Tokyo'`;
        const slug = crypto.randomUUID();
        const country = "UNITED_KINGDOM";
        const { id: cinemaId } = await tx.cinema.create({
          data: {
            slug,
            name: slug,
            country,
            city: { create: { country, name: slug, slug } },
          },
        });
        const { id: movieId } = await tx.movie.create({
          data: { name: slug, normalizedTitle: slug, canonicalKey: slug },
        });
        const from = new Date("2099-12-31T00:00Z");
        const to = new Date("2100-01-01T00:00Z");
        const slot = {
          cinemaId,
          movieId,
          sourceProvider: "TheLight",
          providerFilmId: "film",
          providerSessionId: "venue:1",
          rawMovieName: slug,
          showingAdditionalData: [],
          dateTime: new Date("2099-12-30T23:30Z"),
        };
        await tx.showing.createMany({
          data: [
            slot,
            { ...slot, providerSessionId: "venue:2" },
            { ...slot, dateTime: from, providerSessionId: "venue:3" },
            { ...slot, dateTime: to, providerSessionId: "venue:4" },
          ],
        });
        const moved = { ...slot, dateTime: new Date("2099-12-31T23:30Z") };
        for (const bookingUrl of [
          "https://example.org/first",
          "https://example.org/new",
        ]) {
          await reconcileProgramme(
            tx,
            [
              {
                provider: "TheLight",
                cinemaSourceKeys: { [cinemaId]: slug },
                fetchedCinemaIds: [cinemaId],
                completeCinemaPrograms: [{ cinemaId, from, to }],
                movies: [],
                showings: [],
              },
            ],
            [{ ...moved, bookingUrl }],
            new Map(),
            "venue",
          );
        }
        const rows = await tx.showing.findMany({
          where: { cinemaId },
          orderBy: { id: "asc" },
        });
        expect(rows.map((r) => r.isListed)).toEqual([
          false,
          true,
          false,
          true,
          true,
        ]);
        expect(rows.at(-1)).toMatchObject({
          dateTime: moved.dateTime,
          bookingUrl: "https://example.org/new",
        });
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
  },
);

test.skipIf(!url)(
  "a reused ticket number keeps only its current time and film",
  async () => {
    if (
      !url ||
      url !== process.env.DATABASE_URL ||
      !["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
      !new URL(url).pathname.includes("_test_")
    )
      throw new Error("Use a disposable local test database");
    const { db } = await import("@waslaeuftin/db/client");
    const { reconcileProgramme } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
    const rollback = new Error("rollback test fixtures");
    try {
      await db.$transaction(async (tx) => {
        const slug = crypto.randomUUID();
        const country = "ITALY";
        const { id: cinemaId } = await tx.cinema.create({
          data: {
            slug,
            name: slug,
            country,
            city: { create: { country, name: slug, slug } },
          },
        });
        const [a, b] = await Promise.all(
          ["A", "B"].map((name) =>
            tx.movie.create({
              data: {
                name,
                normalizedTitle: name,
                canonicalKey: `${slug}-${name}`,
              },
            }),
          ),
        );
        const film = (movie: typeof a, session: string, hour: number) => ({
          cinemaId,
          movieId: movie!.id,
          sourceProvider: "Webtic",
          providerFilmId: `1:${movie!.name}`,
          providerSessionId: `1:${session}`,
          rawMovieName: movie!.name,
          showingAdditionalData: [],
          dateTime: new Date(Date.UTC(2099, 11, 1, hour)),
        });
        await tx.showing.createMany({
          data: [
            film(a, "moved", 18),
            film(a, "swapped", 19),
            film(a, "unseen", 20),
            film(a, "withdrawn", 21),
            film(a, "renamed", 22),
          ],
        });
        const result = await reconcileProgramme(
          tx,
          [
            {
              provider: "Webtic",
              cinemaSourceKeys: { [cinemaId]: slug },
              fetchedCinemaIds: [cinemaId],
              movies: [],
              showings: [],
              withdrawnTickets: [
                { cinemaId, providerSessionId: "1:withdrawn" },
              ],
            },
          ],
          [
            // A new session takes the old time of the moved one.
            film(b, "moved", 17),
            film(b, "swapped", 19),
            film(a, "new", 18),
            film(a, "replacement", 21),
            { ...film(b, "renamed", 22), providerFilmId: "1:A" },
          ],
        );
        expect(result.identityHolds).toEqual([]);
        const rows = await tx.showing.findMany({
          where: { cinemaId, isListed: true },
          orderBy: { dateTime: "asc" },
        });
        expect(rows.map((r) => [r.providerSessionId, r.rawMovieName])).toEqual([
          ["1:moved", "B"],
          ["1:new", "A"],
          ["1:swapped", "B"],
          ["1:unseen", "A"],
          ["1:replacement", "A"],
          ["1:renamed", "B"],
        ]);
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
  },
);
