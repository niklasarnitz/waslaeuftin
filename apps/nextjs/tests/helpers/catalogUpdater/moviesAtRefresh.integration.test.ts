import { expect, test } from "bun:test";

const url = process.env.PROGRAMME_TEST_DATABASE_URL;

test.skipIf(!url)(
  "MoviesAt moves only the same native performance and film without complete coverage",
  async () => {
    if (
      !url ||
      url !== process.env.DATABASE_URL ||
      !["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
      !new URL(url).pathname.includes("_test_")
    )
      throw new Error("Use a disposable local test database");
    const { db } = await import("@waslaeuftin/db/client");
    const { persistProviderShowings } =
      await import("@waslaeuftin/helpers/catalogUpdater/persistProviderShowings");
    const { providerSourceKey } =
      await import("@waslaeuftin/helpers/catalogUpdater/providerSourceKey");
    const slug = crypto.randomUUID();
    const city = await db.city.create({
      data: { name: slug, slug, country: "IRELAND" },
    });
    const movieIds: number[] = [];
    try {
      const cinema = await db.cinema.create({
        data: {
          name: slug,
          slug,
          cityId: city.id,
          country: "IRELAND",
          irelandProvider: "MoviesAt",
          irelandCinemaId: "dundrum",
        },
      });
      const otherCinema = await db.cinema.create({
        data: {
          name: slug,
          slug: `${slug}-other`,
          cityId: city.id,
          country: "IRELAND",
        },
      });
      for (const suffix of ["first", "second"]) {
        const movie = await db.movie.create({
          data: {
            name: `${slug}-${suffix}`,
            normalizedTitle: `${slug}-${suffix}`,
            canonicalKey: `${slug}-${suffix}`,
          },
        });
        movieIds.push(movie.id);
      }
      const original = {
        cinemaId: cinema.id,
        movieId: movieIds[0]!,
        rawMovieName: "Original film",
        sourceProvider: "MoviesAt",
        providerSessionId: "moviesatdundrum.admit-one.eu:123",
        showingAdditionalData: [],
        dateTime: new Date("2099-12-30T19:00Z"),
      };
      const controls = [
        { ...original, providerSessionId: "moviesatdundrum.admit-one.eu:124" },
        {
          ...original,
          sourceProvider: "OdeonIE",
          dateTime: new Date("2099-12-27T19:00Z"),
        },
        { ...original, cinemaId: otherCinema.id },
        { ...original, providerSessionId: "moviesatswords.admit-one.eu:123" },
        { ...original, dateTime: new Date("2000-01-01T19:00Z") },
        { ...original, movieId: movieIds[1]! },
        {
          ...original,
          rawMovieName: "Different film with same resolution",
          dateTime: new Date("2099-12-29T19:00Z"),
        },
        {
          ...original,
          providerFilmId: "conflicting-film",
          dateTime: new Date("2099-12-28T19:00Z"),
        },
        { ...original, providerSessionId: "entertainment.ie:composite" },
        { ...original, providerSessionId: "moviesatdundrum.admit-one.eu:125" },
        {
          ...original,
          sourceProvider: "CineworldIE",
          providerSessionId: "moviesatdundrum.admit-one.eu:126",
        },
      ];
      const old = await db.showing.create({ data: original });
      const protectedIds: number[] = [];
      for (const control of controls) {
        const row = await db.showing.create({ data: control });
        protectedIds.push(row.id);
      }
      const moved = { ...original, dateTime: new Date("2099-12-31T20:00Z") };
      const incoming = [
        moved,
        { ...moved, providerSessionId: "entertainment.ie:composite" },
        {
          ...moved,
          movieId: movieIds[1]!,
          rawMovieName: "Reused code for a different film",
          providerSessionId: "moviesatdundrum.admit-one.eu:125",
        },
        {
          ...moved,
          sourceProvider: "CineworldIE",
          providerSessionId: "moviesatdundrum.admit-one.eu:126",
        },
      ];
      const catalog = {
        provider: "MoviesAt",
        fetchedCinemaIds: [cinema.id],
        cinemaSourceKeys: {
          [cinema.id]: providerSourceKey("MoviesAt", cinema),
        },
        movies: [],
        showings: [],
        // Intentionally no completeCinemaPrograms: alternative listings are partial.
      };
      for (const bookingUrl of [
        "https://example.org/first",
        "https://example.org/updated",
      ]) {
        expect(
          await persistProviderShowings(
            [catalog],
            incoming.map((row) => ({ ...row, bookingUrl })),
          ),
        ).toMatchObject({ heldShowings: 0 });
        expect(
          await db.showing.findUniqueOrThrow({ where: { id: old.id } }),
        ).toMatchObject({ isListed: false });
        expect(
          await db.showing.count({
            where: { id: { in: protectedIds }, isListed: true },
          }),
        ).toBe(controls.length);
        expect(
          await db.showing.count({
            where: {
              cinemaId: cinema.id,
              dateTime: moved.dateTime,
              isListed: true,
              bookingUrl,
            },
          }),
        ).toBe(incoming.length);
      }
      expect(
        await db.cinema.findUniqueOrThrow({ where: { id: cinema.id } }),
      ).toMatchObject({ lastFetchedAt: expect.any(Date) });
    } finally {
      const cinemas = await db.cinema.findMany({
        where: { cityId: city.id },
        select: { id: true },
      });
      await db.showing.deleteMany({
        where: { cinemaId: { in: cinemas.map((cinema) => cinema.id) } },
      });
      await db.cinema.deleteMany({ where: { cityId: city.id } });
      await db.city.delete({ where: { id: city.id } });
      await db.movie.deleteMany({ where: { id: { in: movieIds } } });
    }
  },
);
