import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import { Prisma } from "@waslaeuftin/db";
import { db } from "@waslaeuftin/db/client";
import { noNativeCinemaProvider } from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";
import { providerSourceKey } from "@waslaeuftin/helpers/catalogUpdater/providerSourceKey";

export const showingSlotKey = (
  row: Pick<
    Prisma.ShowingCreateManyInput,
    "cinemaId" | "movieId" | "dateTime" | "providerSessionId"
  >,
) =>
  JSON.stringify([
    row.cinemaId,
    row.movieId,
    new Date(row.dateTime).toISOString(),
    row.providerSessionId ?? "",
  ]);

/** Exact-slot refresh: a session must never reactivate another auditorium. */
export const refreshShowingBatch = async (
  tx: Prisma.TransactionClient,
  batch: Prisma.ShowingCreateManyInput[],
) => {
  const rows = [
    ...new Map(batch.map((row) => [showingSlotKey(row), row])).values(),
  ];
  const result = await tx.showing.createMany({
    data: rows,
    skipDuplicates: true,
  });
  await tx.$executeRaw`
    UPDATE "Showing" AS s SET
      "isListed" = true,
      "rawMovieName" = incoming."rawMovieName",
      "bookingUrl" = incoming."bookingUrl",
      "showingAdditionalData" = incoming."showingAdditionalData",
      "sourceProvider" = incoming."sourceProvider",
      "providerFilmId" = incoming."providerFilmId",
      "sourceMetadata" = incoming."sourceMetadata",
      "sourceEvidence" = incoming."sourceEvidence",
      "matcherVersion" = incoming."matcherVersion",
      "matchEvaluatedAt" = incoming."matchEvaluatedAt",
      "matchEvaluation" = incoming."matchEvaluation",
      "updatedAt" = CURRENT_TIMESTAMP
    FROM jsonb_to_recordset(${JSON.stringify(rows.map((row) => ({ ...row, providerSessionId: row.providerSessionId ?? "" })))}::jsonb) AS incoming(
      "cinemaId" integer, "movieId" integer, "dateTime" timestamp(3),
      "rawMovieName" text, "bookingUrl" text, "showingAdditionalData" text[],
      "sourceProvider" text, "providerFilmId" text, "providerSessionId" text,
      "sourceMetadata" jsonb, "sourceEvidence" jsonb, "matcherVersion" integer,
      "matchEvaluatedAt" timestamp(3), "matchEvaluation" jsonb
    )
    WHERE s."cinemaId" = incoming."cinemaId"
      AND s."movieId" = incoming."movieId"
      AND s."dateTime" = incoming."dateTime"
      AND s."providerSessionId" = incoming."providerSessionId"
  `;
  return result.count;
};

export const persistProviderShowings = async (
  catalogs: ProviderCatalog[],
  showings: Prisma.ShowingCreateManyInput[],
  assertOwner?: (tx: Prisma.TransactionClient) => Promise<void>,
) => {
  const modern = catalogs.some(
    (catalog) => catalog.cinemaSourceKeys || catalog.completeCinemaPrograms,
  );
  const ids = [
    ...new Set(
      catalogs.flatMap((catalog) => [
        ...(catalog.fetchedCinemaIds ?? []),
        ...catalog.showings.map((row) => row.cinemaId),
      ]),
    ),
  ];
  if (!ids.length) return { createdCount: 0, heldShowings: 0 };
  const windows = catalogs.flatMap((catalog) =>
    (catalog.completeCinemaPrograms ?? []).map((window) => ({
      ...window,
      provider: catalog.provider,
    })),
  );
  for (const window of windows) {
    if (
      !ids.includes(window.cinemaId) ||
      !Number.isFinite(window.from.getTime()) ||
      (window.to &&
        (!Number.isFinite(window.to.getTime()) || window.to <= window.from)) ||
      !window.provider ||
      !catalogs.some((catalog) => catalog.cinemaSourceKeys?.[window.cinemaId])
    )
      throw new Error("Invalid complete cinema programme window");
  }
  return db.$transaction(
    async (tx) => {
      await assertOwner?.(tx);
      await tx.$queryRaw`SELECT "id" FROM "Cinema" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
      await tx.$queryRaw`SELECT m."id" FROM "KinoHeldCinemasMetadata" m JOIN "Cinema" c ON c."kinoHeldCinemasMetadataId" = m."id" WHERE c."id" IN (${Prisma.join(ids)}) ORDER BY m."id" FOR UPDATE OF m`;
      await tx.$queryRaw`SELECT m."id" FROM "ComtradaCineOrderMetadata" m JOIN "Cinema" c ON c."comtradaCineOrderMetadataId" = m."id" WHERE c."id" IN (${Prisma.join(ids)}) ORDER BY m."id" FOR UPDATE OF m`;
      await tx.$queryRaw`SELECT m."id" FROM "CinemaxxVueCinemasMetadata" m JOIN "Cinema" c ON c."cinemaxxVueCinemasMetadataId" = m."id" WHERE c."id" IN (${Prisma.join(ids)}) ORDER BY m."id" FOR UPDATE OF m`;
      const owned = modern
        ? await tx.cinema.findMany({
            where: { id: { in: ids } },
            include: {
              kinoHeldCinemasMetadata: true,
              comtradaCineOrderMetadata: true,
              cinemaxxVueCinemasMetadata: true,
            },
          })
        : [];
      for (const id of modern ? ids : []) {
        const cinema = owned.find((row) => row.id === id);
        const relevant = catalogs.filter(
          (catalog) =>
            catalog.fetchedCinemaIds?.includes(id) ||
            catalog.showings.some((row) => row.cinemaId === id),
        );
        if (
          !cinema ||
          relevant.some(
            (catalog) =>
              !catalog.provider ||
              !catalog.cinemaSourceKeys?.[id] ||
              catalog.cinemaSourceKeys[id] !==
                providerSourceKey(catalog.provider, cinema),
          )
        )
          throw new Error("Provider cinema mapping changed during refresh");
      }
      const kinoheldIds = [
        ...new Set(
          showings
            .filter((row) => row.sourceProvider === "KinoHeld")
            .map((row) => row.cinemaId),
        ),
      ];
      if (
        kinoheldIds.length &&
        (await tx.cinema.count({
          where: {
            id: { in: kinoheldIds },
            cinemaxxVueCinemasMetadataId: null,
            comtradaCineOrderMetadataId: null,
            ...noNativeCinemaProvider,
          },
        })) !== kinoheldIds.length
      )
        throw new Error(
          "Kinoheld cinema switched to a native provider during refresh",
        );

      const select = {
        cinemaId: true,
        movieId: true,
        dateTime: true,
        providerSessionId: true,
        isListed: true,
        rawMovieName: true,
        sourceProvider: true,
        providerFilmId: true,
      } as const;
      type Slot = Pick<Prisma.ShowingCreateManyInput, keyof typeof select>;
      const slotKey = (row: Slot) =>
        JSON.stringify([
          row.cinemaId,
          new Date(row.dateTime).toISOString(),
          row.providerSessionId ?? "",
        ]);
      const slots = new Map<string, Slot[]>();
      const timesByCinema = new Map<number, Set<number>>();
      for (const row of showings) {
        const times = timesByCinema.get(row.cinemaId) ?? new Set<number>();
        times.add(new Date(row.dateTime).getTime());
        timesByCinema.set(row.cinemaId, times);
      }
      for (const [cinemaId, values] of timesByCinema) {
        const times = [...values];
        for (let offset = 0; offset < times.length; offset += 500) {
          const occupied = await tx.showing.findMany({
            where: {
              cinemaId,
              dateTime: {
                in: times
                  .slice(offset, offset + 500)
                  .map((time) => new Date(time)),
              },
            },
            select,
          });
          for (const row of occupied) {
            const key = slotKey(row);
            const group = slots.get(key) ?? [];
            group.push(row);
            slots.set(key, group);
          }
        }
      }
      const heldCinemas = new Set<number>();
      const candidates: typeof showings = [];
      for (const row of showings) {
        const key = slotKey(row);
        const group = slots.get(key) ?? [];
        const conflict = group.some(
          (existing) =>
            existing.isListed !== false &&
            existing.movieId !== row.movieId &&
            !(
              existing.sourceProvider === row.sourceProvider &&
              existing.providerFilmId &&
              row.providerFilmId &&
              existing.providerFilmId !== row.providerFilmId
            ) &&
            (existing.rawMovieName === row.rawMovieName ||
              (existing.sourceProvider === row.sourceProvider &&
                !!row.providerFilmId &&
                existing.providerFilmId === row.providerFilmId)),
        );
        if (conflict) {
          heldCinemas.add(row.cinemaId);
          if (!modern) continue;
        }
        candidates.push(row);
        group.push(row);
        slots.set(key, group);
      }
      // A held identity makes the venue's refresh incomplete. Do not withdraw any
      // of its previous sessions or advance its freshness.
      const admitted = candidates.filter(
        (row) => !modern || !heldCinemas.has(row.cinemaId),
      );
      for (const window of windows) {
        if (heldCinemas.has(window.cinemaId)) continue;
        const providers =
          window.provider === "ComtradaCineOrder"
            ? [window.provider, "KinoHeld", "Cinfinity"]
            : [window.provider!];
        await tx.showing.updateMany({
          where: {
            cinemaId: window.cinemaId,
            OR: [
              { sourceProvider: { in: providers } },
              { sourceProvider: null },
            ],
            dateTime: {
              gte: new Date(Math.max(window.from.getTime(), Date.now())),
              ...(window.to ? { lt: window.to } : {}),
            },
          },
          data: { isListed: false },
        });
      }
      let createdCount = 0;
      for (let offset = 0; offset < admitted.length; offset += 1000)
        createdCount += await refreshShowingBatch(
          tx,
          admitted.slice(offset, offset + 1000),
        );
      // Fetch success is not the same as replacement completeness. A valid source
      // without a certified window may advance freshness, but never withdraw slots.
      const fresh = [
        ...new Set(
          catalogs.flatMap((catalog) =>
            catalog.cinemaSourceKeys ? (catalog.fetchedCinemaIds ?? []) : [],
          ),
        ),
      ].filter((id) => !heldCinemas.has(id));
      if (fresh.length)
        await tx.cinema.updateMany({
          where: { id: { in: fresh } },
          data: { lastFetchedAt: new Date() },
        });
      return { createdCount, heldShowings: showings.length - admitted.length };
    },
    { timeout: 30_000 },
  );
};
