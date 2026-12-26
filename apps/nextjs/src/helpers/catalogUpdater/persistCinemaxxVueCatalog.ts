import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import type { ResolveProgressReporter } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";
import { Prisma } from "@waslaeuftin/db";
import { db } from "@waslaeuftin/db/client";
import { refreshShowingBatch } from "@waslaeuftin/helpers/catalogUpdater/persistProviderShowings";
import { providerSourceKey } from "@waslaeuftin/helpers/catalogUpdater/providerSourceKey";
import { resolveAndPersistCatalog } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";

export interface CinemaxxVueMapping {
  id: number;
  providerCinemaId: number;
  previousSourceKey?: string;
}

// Only explicit activation changes configuration. A normal refresh compares the
// exact mapping observed by the fetch under the same lock as all listing writes.
export const persistCinemaxxVueCatalog = async (
  catalogs: ProviderCatalog[],
  mappings: CinemaxxVueMapping[],
  progress?: ResolveProgressReporter,
  options?: { activate?: boolean },
) => {
  const cinemaIds = mappings.map((mapping) => mapping.id);
  if (new Set(cinemaIds).size !== cinemaIds.length)
    throw new Error("Duplicate CinemaxX/Vue cinema mapping");
  if (!cinemaIds.length && !catalogs.some((catalog) => catalog.showings.length))
    return resolveAndPersistCatalog(catalogs, progress, async () => 0);
  for (const mapping of mappings) {
    const relevant = catalogs.filter((catalog) =>
      catalog.fetchedCinemaIds?.includes(mapping.id),
    );
    if (
      !relevant.length ||
      relevant.some(
        (catalog) =>
          catalog.provider !== "CinemaxxVue" ||
          catalog.cinemaSourceKeys?.[mapping.id] !==
            String(mapping.providerCinemaId) ||
          !catalog.completeCinemaPrograms?.some(
            (window) => window.cinemaId === mapping.id,
          ),
      )
    )
      throw new Error(
        `Refusing empty or unvalidated CinemaxX/Vue catalog for cinema ${mapping.id}`,
      );
    if (options?.activate && !mapping.previousSourceKey)
      throw new Error(
        "CinemaxX/Vue activation requires the previous source mapping",
      );
  }
  const sessions = new Map<string, string>();
  for (const catalog of catalogs) {
    for (const showing of catalog.showings) {
      if (
        showing.provider !== "CinemaxxVue" ||
        !showing.providerSessionId ||
        !cinemaIds.includes(showing.cinemaId)
      )
        throw new Error("Invalid CinemaxX/Vue cinema/session identity");
      const key = `${showing.cinemaId}:${showing.providerSessionId}`;
      const fingerprint = JSON.stringify(showing);
      if (sessions.has(key) && sessions.get(key) !== fingerprint)
        throw new Error("Conflicting CinemaxX/Vue session identity");
      sessions.set(key, fingerprint);
    }
  }
  return resolveAndPersistCatalog(
    catalogs,
    progress,
    async (showings, activeCatalogs) => {
      const activeCinemaIds = new Set(
        activeCatalogs.flatMap((catalog) => catalog.fetchedCinemaIds ?? []),
      );
      const cinemaIds = mappings
        .filter((mapping) => activeCinemaIds.has(mapping.id))
        .map((mapping) => mapping.id);
      if (!cinemaIds.length) return 0;
      return db.$transaction(
        async (tx) => {
          await progress?.assertOwner?.(tx);
          await tx.$queryRaw`SELECT "id" FROM "Cinema" WHERE "id" IN (${Prisma.join(cinemaIds)}) ORDER BY "id" FOR UPDATE`;
          await tx.$queryRaw`SELECT m."id" FROM "CinemaxxVueCinemasMetadata" m JOIN "Cinema" c ON c."cinemaxxVueCinemasMetadataId" = m."id" WHERE c."id" IN (${Prisma.join(cinemaIds)}) ORDER BY m."id" FOR UPDATE OF m`;
          const cinemas = await tx.cinema.findMany({
            where: { id: { in: cinemaIds } },
            include: {
              cinemaxxVueCinemasMetadata: true,
              kinoHeldCinemasMetadata: true,
              comtradaCineOrderMetadata: true,
            },
          });
          for (const mapping of mappings.filter((mapping) =>
            activeCinemaIds.has(mapping.id),
          )) {
            const cinema = cinemas.find((row) => row.id === mapping.id);
            if (
              !cinema ||
              cinema.yorckCinemaId ||
              cinema.cinetixxCinemaId ||
              cinema.cineprogBaseUrl ||
              cinema.uciCinemaId ||
              cinema.dieselKinoSlug ||
              cinema.starMovieSlug ||
              cinema.megaplexSlug ||
              cinema.cineStarCinemaId ||
              cinema.cineplexCinemaId ||
              cinema.cinfinityCinemaId ||
              cinema.cineplexxAtCinemaId ||
              cinema.isKinoTicketsExpress ||
              cinema.premiumKinoSubdomain ||
              cinema.comtradaCineOrderMetadataId ||
              (options?.activate
                ? providerSourceKey("CinemaxxVue", cinema) !==
                  mapping.previousSourceKey
                : cinema.cinemaxxVueCinemasMetadata?.cinemaId !==
                  mapping.providerCinemaId)
            )
              throw new Error("CinemaxX/Vue mapping changed during refresh");
          }
          for (const catalog of activeCatalogs)
            for (const window of catalog.completeCinemaPrograms ?? []) {
              if (
                !cinemaIds.includes(window.cinemaId) ||
                !Number.isFinite(window.from.getTime()) ||
                (window.to &&
                  (!Number.isFinite(window.to.getTime()) ||
                    window.to <= window.from))
              )
                throw new Error("Invalid CinemaxX/Vue coverage window");
              await tx.showing.updateMany({
                where: {
                  cinemaId: window.cinemaId,
                  dateTime: {
                    gte: new Date(Math.max(window.from.getTime(), Date.now())),
                    ...(window.to ? { lt: window.to } : {}),
                  },
                  ...(options?.activate
                    ? {}
                    : {
                        OR: [
                          { sourceProvider: "CinemaxxVue" },
                          { sourceProvider: "KinoHeld" },
                          { sourceProvider: null },
                        ],
                      }),
                },
                data: { isListed: false },
              });
            }
          let count = 0;
          for (let offset = 0; offset < showings.length; offset += 1000)
            count += await refreshShowingBatch(
              tx,
              showings.slice(offset, offset + 1000),
            );
          if (options?.activate)
            for (const mapping of mappings.filter((mapping) =>
              activeCinemaIds.has(mapping.id),
            ))
              await tx.cinema.update({
                where: { id: mapping.id },
                data: {
                  kinoHeldCinemasMetadata: { disconnect: true },
                  cinemaxxVueCinemasMetadata: {
                    upsert: {
                      create: { cinemaId: mapping.providerCinemaId },
                      update: { cinemaId: mapping.providerCinemaId },
                    },
                  },
                },
              });
          await tx.cinema.updateMany({
            where: { id: { in: cinemaIds } },
            data: { lastFetchedAt: new Date() },
          });
          return count;
        },
        { timeout: 30_000 },
      );
    },
  );
};
