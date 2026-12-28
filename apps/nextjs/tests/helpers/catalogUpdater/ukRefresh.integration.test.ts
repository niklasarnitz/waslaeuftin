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
