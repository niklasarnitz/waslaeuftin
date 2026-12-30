import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";

const url = process.env.POLL_TEST_DATABASE_URL;

test.skipIf(!url)(
  "a hidden cinema leaves city, search and nearby lists, but its old link still opens",
  async () => {
    if (
      !url ||
      url !== process.env.DATABASE_URL ||
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname) ||
      !new URL(url).pathname.startsWith("/reminder_test_")
    )
      throw new Error("Use a disposable local reminder_test_* database");
    const { db } = await import("@waslaeuftin/db/client");
    const { cinemaRouter } =
      await import("@waslaeuftin/api/internal/router/cinema");
    const { citiesRouter } =
      await import("@waslaeuftin/api/internal/router/cities");
    const cinemas = cinemaRouter.createCaller({ db, headers: new Headers() });
    const cities = citiesRouter.createCaller({ db, headers: new Headers() });
    const slug = randomUUID();
    const city = await db.city.create({
      data: { name: slug, slug, country: "GERMANY" },
    });
    try {
      const create = (name: string, isHidden: boolean) =>
        db.cinema.create({
          data: {
            name,
            slug: name,
            cityId: city.id,
            country: "GERMANY",
            latitude: 1,
            longitude: 1,
            isHidden,
          },
        });
      const open = await create(`${slug}-open`, false);
      const closed = await create(`${slug}-closed`, true);

      const listed = (await cities.getCities(slug)).find(
        ({ id }) => id === city.id,
      );
      expect(listed?.cinemas.map(({ id }) => id)).toEqual([open.id]);
      expect(listed?._count.cinemas).toBe(1);
      expect(
        (
          await cinemas.getNearbyCinemas({
            latitude: 1,
            longitude: 1,
            maxDistanceKm: 1,
          })
        ).map(({ id }) => id),
      ).toEqual([open.id]);
      expect(
        (
          await cinemas.getCinemaBySlug({
            cinemaId: closed.id,
            cinemaSlug: closed.slug,
          })
        )?.id,
      ).toBe(closed.id);
    } finally {
      await db.cinema.deleteMany({ where: { cityId: city.id } });
      await db.city.delete({ where: { id: city.id } });
    }
  },
);
