import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import type { ResolveProgressReporter } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";
import { resolveAndPersistCatalog } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";

/** CineOrder parsers validate full programmes; generic persistence checks the
 * configuration captured before fetch and commits freshness with the slots. */
export const persistComtradaCineOrderCatalog = async (
  catalogs: ProviderCatalog[],
  progress?: ResolveProgressReporter,
) => {
  if (
    catalogs.some(
      (catalog) =>
        catalog.provider !== "ComtradaCineOrder" ||
        catalog.showings.some(
          (showing) =>
            showing.provider !== catalog.provider ||
            !showing.providerSessionId ||
            !catalog.fetchedCinemaIds?.includes(showing.cinemaId) ||
            !catalog.cinemaSourceKeys?.[showing.cinemaId],
        ),
    )
  )
    throw new Error("Invalid CineOrder refresh ownership");
  return resolveAndPersistCatalog(catalogs, progress);
};
