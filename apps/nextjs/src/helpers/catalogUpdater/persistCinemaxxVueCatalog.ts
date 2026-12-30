import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import type { ResolveProgressReporter } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";
import { Prisma } from "@waslaeuftin/db";
import { db } from "@waslaeuftin/db/client";
import { reconcileProgramme } from "@waslaeuftin/helpers/catalogUpdater/persistProviderShowings";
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
  if (
    catalogs.some((catalog) =>
      catalog.fetchedCinemaIds?.some((id) => !cinemaIds.includes(id)),
    )
  )
    throw new Error("Missing CinemaxX/Vue mapping");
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
    async (showings, activeCatalogs, promotions) => {
      const activeCinemaIds = new Set(
        activeCatalogs.flatMap((catalog) => catalog.fetchedCinemaIds ?? []),
      );
      const cinemaIds = mappings
        .filter((mapping) => activeCinemaIds.has(mapping.id))
        .map((mapping) => mapping.id);
      if (!cinemaIds.length)
        return { createdCount: 0, heldShowings: 0, identityHolds: [] };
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
              cinema.cineamoCinemaId ||
              cinema.dolphinHost ||
              cinema.uciCinemaId ||
              cinema.dieselKinoSlug ||
              cinema.starMovieSlug ||
              cinema.megaplexSlug ||
              cinema.italyProvider ||
              cinema.myVueCinemaId ||
              cinema.everymanCinemaId ||
              cinema.showcaseCinemaId ||
              cinema.picturehouseCinemaId ||
              cinema.theLightSlug ||
              cinema.odeonCinemaId ||
              cinema.cineworldCinemaId ||
              cinema.merlinSlug ||
              cinema.picturedromeSlug ||
              cinema.reelSlug ||
              cinema.welshIndependentSlug ||
              cinema.irelandProvider ||
              cinema.denmarkProvider ||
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
          const result = await reconcileProgramme(
            tx,
            activeCatalogs,
            showings,
            promotions,
            options?.activate ? "activation" : "provider",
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
          return result;
        },
        { timeout: 30_000 },
      );
    },
  );
};
