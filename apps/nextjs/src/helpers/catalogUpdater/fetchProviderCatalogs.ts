import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import type { Cinema, Prisma } from "@waslaeuftin/db";
import type {
  FetchProgressReporter,
  ProviderFetchOptions,
} from "@waslaeuftin/helpers/catalogUpdater/fetchHelpers";
import type { NativeProviderName } from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";
import {
  createCinemaxxVueClient,
  createDanishClient,
  createMyVueClient,
  createTheSpaceClient,
  getCineplexMovies,
  getCineplexxATMovies,
  getCineStarMovies,
  getCinfinityMovies,
  getComtradaCineOrderMovies,
  getKinoHeldMovies,
  getKinoTicketsExpressMovies,
  getPremiumKinoMovies,
  isDanishProvider,
} from "@waslaeuftin/cinema-providers/server";
import { db } from "@waslaeuftin/db/client";
import {
  chunkArray,
  shouldFetchCinema,
  withTimeLimit,
} from "@waslaeuftin/helpers/catalogUpdater/fetchHelpers";
import { findWithdrawnTickets } from "@waslaeuftin/helpers/catalogUpdater/findWithdrawnTickets";
import {
  fetchNativeCinema,
  isEnglishLanguageProvider,
  isItalyProvider,
  nativeProviderWhere,
  noNativeCinemaProvider,
} from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";
import { providerSourceKey } from "@waslaeuftin/helpers/catalogUpdater/providerSourceKey";

type Result = {
  movies: ProviderCatalog["movies"];
  showings: ProviderCatalog["showings"] | ProviderCatalog["showings"][];
  completeCinemaPrograms?: ProviderCatalog["completeCinemaPrograms"];
  cinemaSourceKeys?: ProviderCatalog["cinemaSourceKeys"];
};
type ConfiguredCinema = Prisma.CinemaGetPayload<{
  include: {
    kinoHeldCinemasMetadata: true;
    comtradaCineOrderMetadata: true;
    cinemaxxVueCinemasMetadata: true;
  };
}>;

class InvalidProgramme extends Error {}

/**
 * Adapter errors can contain credentials: proxy logins and keys in URLs, tokens
 * in response bodies. Keep the reason, but drop those parts before logging.
 */
const describeAdapterError = (error: unknown) => {
  if (!(error instanceof Error)) return "unknown error";
  const [first = "", ...rest] = error.message.split("\n");
  // Bun's subprocess prints a code excerpt before the actual error line.
  const detail = rest.find((line) => /^\s*\w*error:/i.test(line)) ?? "";
  // Node only says "fetch failed" and puts the reason into the cause.
  const cause = error.cause instanceof Error ? `(${error.cause.message})` : "";
  return [first, detail, cause]
    .join(" ")
    .replace(/(status code \d+):.*/, "$1")
    .replace(/\b([a-z][a-z\d+.-]*:\/\/)(?:[^\s/?#]*@)?([^\s?#]*)\S*/gi, "$1$2")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
};

// Well above the slowest regular cinema. A request that never settles costs
// one cinema instead of the provider's whole runtime.
const MAX_CINEMA_FETCH_MS = 10 * 60 * 1000;

// This only orchestrates bounded per-venue I/O. Provider parsers still own their
// validation, pagination, session rules and coverage; there is no shared parser.
const fetchVenues = async (
  provider: string,
  where: Prisma.CinemaWhereInput,
  fetchCinema: (cinema: ConfiguredCinema) => Promise<Result>,
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
  completeFuture = false,
): Promise<ProviderCatalog> => {
  const cinemas = (
    await db.cinema.findMany({
      where,
      include: {
        kinoHeldCinemasMetadata: true,
        comtradaCineOrderMetadata: true,
        cinemaxxVueCinemasMetadata: true,
      },
    })
  ).filter((cinema) => shouldFetchCinema(cinema.lastFetchedAt, options));
  const catalog: ProviderCatalog = {
    provider,
    movies: [],
    showings: [],
    fetchedCinemaIds: [],
    failedCinemaIds: [],
    cinemaSourceKeys: {},
    completeCinemaPrograms: [],
    withdrawnTickets: [],
  };
  await progress?.onCinemasSelected(cinemas.length);
  let rateLimited = false;
  // These services limit requests across venues, including different subdomains.
  const pauseMs =
    provider === "18tickets" ? 5300 : provider === "Cinebot" ? 2000 : 0;
  for (const chunk of chunkArray(cinemas, pauseMs ? 1 : 4)) {
    // Defer the rest of a throttled chain until its next scheduled run.
    if (rateLimited) {
      catalog.failedCinemaIds!.push(...chunk.map((cinema) => cinema.id));
      await progress?.onChunkProcessed(chunk.length, chunk.length);
      continue;
    }
    if (pauseMs && chunk[0] !== cinemas[0])
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    const results = await Promise.allSettled(
      chunk.map(async (cinema) => {
        const from = new Date();
        const result = await withTimeLimit(
          fetchCinema(cinema),
          MAX_CINEMA_FETCH_MS,
          new InvalidProgramme("Cinema time limit exceeded (10 minutes)"),
        );
        const showings = result.showings.flat();
        if (
          showings.some(
            (showing) =>
              showing.cinemaId !== cinema.id ||
              !showing.movieName?.trim() ||
              !(showing.dateTime instanceof Date) ||
              !Number.isFinite(showing.dateTime.getTime()),
          )
        )
          throw new InvalidProgramme("Invalid cinema programme");
        if (
          result.movies.some(
            (movie) => movie.cinemaId !== cinema.id || !movie.name?.trim(),
          )
        )
          throw new InvalidProgramme("Invalid cinema film identity");
        const sessions = new Map<string, string>();
        for (const showing of showings) {
          if (!showing.providerSessionId) continue;
          const fingerprint = JSON.stringify(showing);
          const previous = sessions.get(showing.providerSessionId);
          if (previous && previous !== fingerprint)
            throw new InvalidProgramme("Conflicting cinema session identity");
          sessions.set(showing.providerSessionId, fingerprint);
        }
        // Only structured complete APIs explicitly support a valid empty response.
        // Kinoheld has one too, but it could hide an outage. Accept it only for
        // cinemas without upcoming listings, where there is nothing to lose.
        if (
          !showings.length &&
          !result.completeCinemaPrograms?.length &&
          (provider !== "KinoHeld" ||
            (await db.showing.count({
              where: {
                cinemaId: cinema.id,
                isListed: true,
                dateTime: { gte: from },
              },
            })))
        )
          throw new InvalidProgramme("Unconfirmed empty cinema programme");
        const withdrawnTickets = await findWithdrawnTickets(
          provider,
          cinema,
          showings,
          pauseMs,
        );
        return { ...result, showings, from, withdrawnTickets };
      }),
    );
    for (const [index, result] of results.entries()) {
      const cinema = chunk[index]!;
      if (result.status === "rejected") {
        if (
          (isEnglishLanguageProvider(provider) ||
            isItalyProvider(provider) ||
            isDanishProvider(provider)) &&
          result.reason instanceof Error &&
          /(?:HTTP |status code )429\b/.test(result.reason.message)
        )
          rateLimited = true;
        const reason =
          result.reason instanceof InvalidProgramme
            ? result.reason.message
            : `Provider request or parsing failed: ${describeAdapterError(result.reason)}`;
        console.warn(
          `[ProviderUpdate] ${provider}, cinema ${cinema.id}: ${reason}`,
        );
        catalog.failedCinemaIds!.push(cinema.id);
        continue;
      }
      catalog.movies.push(...result.value.movies);
      catalog.showings.push(...result.value.showings);
      catalog.withdrawnTickets!.push(...result.value.withdrawnTickets);
      catalog.fetchedCinemaIds!.push(cinema.id);
      catalog.cinemaSourceKeys![cinema.id] =
        result.value.cinemaSourceKeys?.[cinema.id] ??
        providerSourceKey(provider, cinema);
      catalog.completeCinemaPrograms!.push(
        ...(result.value.completeCinemaPrograms ??
          (completeFuture
            ? [{ cinemaId: cinema.id, from: result.value.from }]
            : [])),
      );
    }
    await progress?.onChunkProcessed(
      chunk.length,
      results.filter((result) => result.status === "rejected").length,
    );
  }
  if (cinemas.length && !catalog.fetchedCinemaIds!.length)
    throw new Error(`${provider}: no cinema programme could be validated`);
  return catalog;
};

export const fetchNativeCatalog = (
  provider: NativeProviderName,
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) => {
  const danish = isDanishProvider(provider) ? createDanishClient() : undefined;
  const vue =
    provider === "TheSpace"
      ? createTheSpaceClient()
      : provider === "MyVue"
        ? createMyVueClient()
        : undefined;
  return fetchVenues(
    provider,
    nativeProviderWhere[provider],
    (cinema: Cinema) => fetchNativeCinema(provider, cinema, vue, danish),
    progress,
    options,
  );
};
export const fetchCinemaxxVueCatalog = (
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) => {
  const client = createCinemaxxVueClient();
  return fetchVenues(
    "CinemaxxVue",
    { cinemaxxVueCinemasMetadataId: { not: null } },
    (cinema) =>
      client.getMovies(cinema.id, cinema.cinemaxxVueCinemasMetadata!.cinemaId),
    progress,
    options,
  );
};
export const fetchCineStarCatalog = (
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) =>
  fetchVenues(
    "CineStar",
    { cineStarCinemaId: { not: null } },
    (cinema) => getCineStarMovies(cinema.id, cinema.cineStarCinemaId!),
    progress,
    options,
    true,
  );
export const fetchCineplexCatalog = (
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) =>
  fetchVenues(
    "Cineplex",
    { cineplexCinemaId: { not: null } },
    (cinema) =>
      getCineplexMovies([
        { cinemaId: cinema.id, cineplexCinemaId: cinema.cineplexCinemaId! },
      ]),
    progress,
    options,
  );
export const fetchCinfinityCatalog = (
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) =>
  fetchVenues(
    "Cinfinity",
    { cinfinityCinemaId: { not: null }, comtradaCineOrderMetadataId: null },
    (cinema) =>
      getCinfinityMovies([
        { cinemaId: cinema.id, cinfinityCinemaId: cinema.cinfinityCinemaId! },
      ]),
    progress,
    options,
  );
export const fetchKinoHeldCatalog = (
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) =>
  fetchVenues(
    "KinoHeld",
    {
      kinoHeldCinemasMetadataId: { not: null },
      cinemaxxVueCinemasMetadataId: null,
      comtradaCineOrderMetadataId: null,
      ...noNativeCinemaProvider,
    },
    (cinema) => getKinoHeldMovies(cinema.id, cinema.kinoHeldCinemasMetadata!),
    progress,
    options,
  );
export const fetchKinoTicketsExpressCatalog = (
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) =>
  fetchVenues(
    "KinoTicketsExpress",
    { isKinoTicketsExpress: true },
    (cinema) =>
      getKinoTicketsExpressMovies(
        cinema.id,
        cinema.kinoTicketsExpressSlug ?? cinema.slug,
      ),
    progress,
    options,
  );
export const fetchPremiumKinoCatalog = (
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) =>
  fetchVenues(
    "PremiumKino",
    { premiumKinoSubdomain: { not: null } },
    (cinema) => getPremiumKinoMovies(cinema.id, cinema.premiumKinoSubdomain!),
    progress,
    options,
    true,
  );
export const fetchCineplexxATCatalog = (
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) =>
  fetchVenues(
    "CineplexxAT",
    { cineplexxAtCinemaId: { not: null } },
    (cinema) => getCineplexxATMovies(cinema.id, cinema.cineplexxAtCinemaId!),
    progress,
    options,
  );
export const fetchComtradaCineOrderCatalog = (
  progress?: FetchProgressReporter,
  options?: ProviderFetchOptions,
) =>
  fetchVenues(
    "ComtradaCineOrder",
    { comtradaCineOrderMetadataId: { not: null } },
    (cinema) =>
      getComtradaCineOrderMovies(cinema.id, cinema.comtradaCineOrderMetadata!),
    progress,
    options,
    true,
  );
