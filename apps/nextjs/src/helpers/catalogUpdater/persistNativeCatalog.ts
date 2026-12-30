import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import type { Cinema } from "@waslaeuftin/db";
import type { IdentityHold } from "@waslaeuftin/helpers/catalogUpdater/persistProviderShowings";
import type { ResolveProgressReporter } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";
import { Prisma } from "@waslaeuftin/db";
import { db } from "@waslaeuftin/db/client";
import {
  nativeCinemaSourceKey,
  nativeProviderNames,
  nativeProviderWhere,
} from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";
import {
  reconcileProgramme,
  splitCinemaBatches,
} from "@waslaeuftin/helpers/catalogUpdater/persistProviderShowings";
import { resolveAndPersistCatalog } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";

export type NativeCinemaMapping = Pick<
  Cinema,
  | "id"
  | "yorckCinemaId"
  | "yorckCinemaSlug"
  | "cinetixxCinemaId"
  | "cineprogBaseUrl"
  | "cineamoCinemaId"
  | "dolphinHost"
  | "uciCinemaId"
  | "uciCinemaSlug"
  | "dieselKinoSlug"
  | "starMovieSlug"
  | "megaplexSlug"
  | "italyProvider"
  | "italyCinemaId"
  | "myVueCinemaId"
  | "everymanCinemaId"
  | "showcaseCinemaId"
  | "picturehouseCinemaId"
  | "theLightSlug"
  | "odeonCinemaId"
  | "cineworldCinemaId"
  | "merlinSlug"
  | "picturedromeSlug"
  | "reelSlug"
  | "welshIndependentSlug"
  | "irelandProvider"
  | "irelandCinemaId"
  | "denmarkProvider"
  | "denmarkCinemaId"
> & { previousSourceKey: string };

// Movie resolution happens before the transaction. Listings, source metadata,
// onboarding mappings and freshness change together, or not at all: per cinema
// in a refresh, for the whole catalogue in an activation.
export const persistNativeCatalog = async (
  catalogs: ProviderCatalog[],
  progress?: ResolveProgressReporter,
  mappings: NativeCinemaMapping[] = [],
) => {
  const provider = nativeProviderNames.find(
    (name) => name === catalogs[0]?.provider,
  );
  if (!provider || catalogs.some((catalog) => catalog.provider !== provider))
    throw new Error("Expected one native provider per refresh");
  const cinemaIds = [
    ...new Set(catalogs.flatMap((catalog) => catalog.fetchedCinemaIds ?? [])),
  ];
  if (
    !cinemaIds.length ||
    mappings.some((mapping) => !cinemaIds.includes(mapping.id))
  )
    throw new Error("Native refresh has no validated cinema mapping");
  const seenSessions = new Set<string>();
  for (const catalog of catalogs) {
    for (const showing of catalog.showings) {
      if (
        !cinemaIds.includes(showing.cinemaId) ||
        showing.provider !== provider ||
        !showing.providerSessionId
      )
        throw new Error("Native refresh contains an invalid source/session");
      const key = `${showing.cinemaId}:${showing.providerSessionId}`;
      if (seenSessions.has(key))
        throw new Error(`Duplicate native session ${key}`);
      seenSessions.add(key);
    }
  }
  for (const id of cinemaIds) {
    if (
      !catalogs.some((catalog) =>
        catalog.showings.some((showing) => showing.cinemaId === id),
      )
    )
      throw new Error(`Refusing empty native refresh for cinema ${id}`);
  }
  return resolveAndPersistCatalog(
    catalogs,
    progress,
    async (showings, activeCatalogs, promotions) => {
      const persistBatch = (
        cinemaIds: number[],
        catalogs: ProviderCatalog[],
        showings: Prisma.ShowingCreateManyInput[],
      ) =>
        db.$transaction(
          async (tx) => {
            await progress?.assertOwner?.(tx);
            await tx.$queryRaw`
        SELECT "id" FROM "Cinema"
        WHERE "id" IN (${Prisma.join(cinemaIds)}) ORDER BY "id" FOR UPDATE
      `;
            for (const { id, previousSourceKey, ...data } of mappings) {
              if (!cinemaIds.includes(id)) continue;
              const previous = await tx.cinema.findUniqueOrThrow({
                where: { id },
              });
              if (
                previous.canonicalCinemaId ||
                nativeCinemaSourceKey(previous) !== previousSourceKey
              )
                throw new Error(
                  "Native provider mapping changed before activation",
                );
              if (
                previous.cinemaxxVueCinemasMetadataId ||
                previous.cineStarCinemaId ||
                previous.cineplexCinemaId ||
                previous.cinfinityCinemaId ||
                previous.cineplexxAtCinemaId ||
                previous.isKinoTicketsExpress ||
                previous.premiumKinoSubdomain ||
                previous.comtradaCineOrderMetadataId
              )
                throw new Error(
                  "Another direct provider was configured before activation",
                );
              await tx.cinema.update({ where: { id }, data });
            }
            const owned = await tx.cinema.findMany({
              where: {
                id: { in: cinemaIds },
                ...nativeProviderWhere[provider],
              },
            });
            if (
              owned.length !== cinemaIds.length ||
              owned.some((cinema) => {
                if (
                  cinema.cinemaxxVueCinemasMetadataId ||
                  cinema.cineStarCinemaId ||
                  cinema.cineplexCinemaId ||
                  cinema.cinfinityCinemaId ||
                  cinema.cineplexxAtCinemaId ||
                  cinema.isKinoTicketsExpress ||
                  cinema.premiumKinoSubdomain ||
                  cinema.comtradaCineOrderMetadataId
                )
                  return true;
                const expected = catalogs
                  .map((catalog) => catalog.cinemaSourceKeys?.[cinema.id])
                  .filter(Boolean);
                return (
                  !expected.length ||
                  expected.some((key) => key !== nativeCinemaSourceKey(cinema))
                );
              })
            )
              throw new Error("Native provider mapping changed during refresh");
            return reconcileProgramme(
              tx,
              catalogs,
              showings,
              promotions,
              mappings.length ? "activation" : "venue",
            );
          },
          { timeout: 30_000 },
        );
      const identityHolds: IdentityHold[] = [];
      let createdCount = 0;
      const fetchedIds = [
        ...new Set(
          activeCatalogs.flatMap((catalog) => catalog.fetchedCinemaIds ?? []),
        ),
      ];
      for (const batch of !mappings.length
        ? splitCinemaBatches(activeCatalogs, showings)
        : fetchedIds.length
          ? [{ ids: fetchedIds, catalogs: activeCatalogs, showings }]
          : []) {
        const result = await persistBatch(
          batch.ids,
          batch.catalogs,
          batch.showings,
        );
        createdCount += result.createdCount;
        identityHolds.push(...result.identityHolds);
      }
      return {
        createdCount,
        heldShowings: identityHolds.length,
        identityHolds,
      };
    },
  );
};
