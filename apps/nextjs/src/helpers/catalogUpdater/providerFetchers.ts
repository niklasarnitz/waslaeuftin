import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import type { Prisma } from "@waslaeuftin/db";
import type {
  FetchProgressReporter,
  ProviderFetchOptions,
} from "@waslaeuftin/helpers/catalogUpdater/fetchHelpers";
import type { resolveAndPersistCatalog } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";
import {
  fetchCinemaxxVueCatalog,
  fetchCineplexCatalog,
  fetchCineplexxATCatalog,
  fetchCineStarCatalog,
  fetchCinfinityCatalog,
  fetchComtradaCineOrderCatalog,
  fetchKinoHeldCatalog,
  fetchKinoTicketsExpressCatalog,
  fetchNativeCatalog,
  fetchPremiumKinoCatalog,
} from "@waslaeuftin/helpers/catalogUpdater/fetchProviderCatalogs";
import {
  nativeProviderNames,
  nativeProviderWhere,
  noNativeCinemaProvider,
} from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";
import { persistCinemaxxVueCatalog } from "@waslaeuftin/helpers/catalogUpdater/persistCinemaxxVueCatalog";
import { persistComtradaCineOrderCatalog } from "@waslaeuftin/helpers/catalogUpdater/persistComtradaCineOrderCatalog";
import { persistNativeCatalog } from "@waslaeuftin/helpers/catalogUpdater/persistNativeCatalog";

export type ProviderFetcher = {
  name: string;
  fetch: (
    progress?: FetchProgressReporter,
    options?: ProviderFetchOptions,
  ) => Promise<ProviderCatalog>;
  /** Selects the cinemas this provider fetches showings for. */
  cinemaWhere: Prisma.CinemaWhereInput;
  persist?: (
    catalogs: ProviderCatalog[],
    progress?: Parameters<typeof resolveAndPersistCatalog>[1],
  ) => ReturnType<typeof resolveAndPersistCatalog>;
};

export const providerFetchers: ProviderFetcher[] = [
  ...nativeProviderNames.map((name) => ({
    name,
    fetch: (progress?: FetchProgressReporter, options?: ProviderFetchOptions) =>
      fetchNativeCatalog(name, progress, options),
    cinemaWhere: nativeProviderWhere[name],
    persist: persistNativeCatalog,
  })),
  {
    name: "CinemaxxVue",
    fetch: fetchCinemaxxVueCatalog,
    cinemaWhere: { cinemaxxVueCinemasMetadataId: { not: null } },
    persist: async (catalogs, progress) => {
      const ids = [
        ...new Set(
          catalogs.flatMap((catalog) => catalog.fetchedCinemaIds ?? []),
        ),
      ];
      return persistCinemaxxVueCatalog(
        catalogs,
        ids.map((id) => {
          const keys = [
            ...new Set(
              catalogs
                .map((catalog) => catalog.cinemaSourceKeys?.[id])
                .filter(Boolean),
            ),
          ];
          const providerCinemaId = Number(keys[0]);
          if (
            keys.length !== 1 ||
            !Number.isSafeInteger(providerCinemaId) ||
            providerCinemaId <= 0
          )
            throw new Error(`Missing fetched CinemaxX/Vue mapping for ${id}`);
          return {
            id,
            providerCinemaId,
          };
        }),
        progress,
      );
    },
  },
  {
    name: "CineStar",
    fetch: fetchCineStarCatalog,
    cinemaWhere: { cineStarCinemaId: { not: null } },
  },
  {
    name: "Cinfinity",
    fetch: fetchCinfinityCatalog,
    cinemaWhere: {
      cinfinityCinemaId: { not: null },
      comtradaCineOrderMetadataId: null,
    },
  },
  {
    name: "Cineplex",
    fetch: fetchCineplexCatalog,
    cinemaWhere: { cineplexCinemaId: { not: null } },
  },
  {
    name: "ComtradaCineOrder",
    fetch: fetchComtradaCineOrderCatalog,
    cinemaWhere: { comtradaCineOrderMetadataId: { not: null } },
    persist: persistComtradaCineOrderCatalog,
  },
  {
    name: "KinoHeld",
    fetch: fetchKinoHeldCatalog,
    cinemaWhere: {
      kinoHeldCinemasMetadataId: { not: null },
      cinemaxxVueCinemasMetadataId: null,
      comtradaCineOrderMetadataId: null,
      ...noNativeCinemaProvider,
    },
  },
  {
    name: "KinoTicketsExpress",
    fetch: fetchKinoTicketsExpressCatalog,
    cinemaWhere: { isKinoTicketsExpress: true },
  },
  {
    name: "PremiumKino",
    fetch: fetchPremiumKinoCatalog,
    cinemaWhere: { premiumKinoSubdomain: { not: null } },
  },
  {
    name: "CineplexxAT",
    fetch: fetchCineplexxATCatalog,
    cinemaWhere: { cineplexxAtCinemaId: { not: null } },
  },
];

export const providerNames = providerFetchers.map((provider) => provider.name);
