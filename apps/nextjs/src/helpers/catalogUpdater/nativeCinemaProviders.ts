import type { Cinema, Prisma } from "@waslaeuftin/db";
import {
  createMyVueClient,
  getCineprogMovies,
  getCinetixxMovies,
  getDieselKinoMovies,
  getMegaplexMovies,
  getPicturehouseMovies,
  getStarMovieMovies,
  getTheLightMovies,
  getUciMovies,
  getWebediaMovies,
  getYorckMovies,
} from "@waslaeuftin/cinema-providers/server";

export const ukProviders = [
  "MyVue",
  "Everyman",
  "Showcase",
  "Picturehouse",
  "TheLight",
] as const;
export const isUkProvider = (name: string | undefined) =>
  ukProviders.some((provider) => provider === name);

export const nativeProviderNames = [
  "Yorck",
  "Cinetixx",
  "Cineprog",
  "UCI",
  "DieselKino",
  "StarMovie",
  "Megaplex",
  ...ukProviders,
] as const;
export type NativeProviderName = (typeof nativeProviderNames)[number];

export const noNativeCinemaProvider = {
  yorckCinemaId: null,
  cinetixxCinemaId: null,
  cineprogBaseUrl: null,
  uciCinemaId: null,
  dieselKinoSlug: null,
  starMovieSlug: null,
  megaplexSlug: null,
  myVueCinemaId: null,
  everymanCinemaId: null,
  showcaseCinemaId: null,
  picturehouseCinemaId: null,
  theLightSlug: null,
} satisfies Prisma.CinemaWhereInput;

export const nativeProviderWhere = {
  Yorck: { yorckCinemaId: { not: null } },
  Cinetixx: { cinetixxCinemaId: { not: null } },
  Cineprog: { cineprogBaseUrl: { not: null } },
  UCI: { uciCinemaId: { not: null } },
  DieselKino: { dieselKinoSlug: { not: null } },
  StarMovie: { starMovieSlug: { not: null } },
  Megaplex: { megaplexSlug: { not: null } },
  MyVue: { myVueCinemaId: { not: null } },
  Everyman: { everymanCinemaId: { not: null } },
  Showcase: { showcaseCinemaId: { not: null } },
  Picturehouse: { picturehouseCinemaId: { not: null } },
  TheLight: { theLightSlug: { not: null } },
} satisfies Record<NativeProviderName, Prisma.CinemaWhereInput>;

export const nativeCinemaSourceKey = (cinema: Cinema) =>
  JSON.stringify([
    cinema.country,
    cinema.yorckCinemaId,
    cinema.yorckCinemaSlug,
    cinema.cinetixxCinemaId,
    cinema.cineprogBaseUrl,
    cinema.uciCinemaId,
    cinema.uciCinemaSlug,
    cinema.dieselKinoSlug,
    cinema.starMovieSlug,
    cinema.megaplexSlug,
    cinema.myVueCinemaId,
    cinema.everymanCinemaId,
    cinema.showcaseCinemaId,
    cinema.picturehouseCinemaId,
    cinema.theLightSlug,
  ]);

export const fetchNativeCinema = async (
  provider: NativeProviderName,
  cinema: Cinema,
  vue?: ReturnType<typeof createMyVueClient>,
) => {
  const from = new Date();
  const uk = isUkProvider(provider);
  if (uk !== (cinema.country === "UNITED_KINGDOM"))
    throw new Error(`Wrong country for ${provider}`);
  const catalog = await fetchConfiguredCinema(provider, cinema, vue);
  if (
    uk &&
    (!catalog.showings.length ||
      catalog.provider !== provider ||
      catalog.showings.some(
        (s) =>
          s.provider !== provider ||
          !s.providerSessionId ||
          s.cinemaId !== cinema.id,
      ) ||
      catalog.completeCinemaPrograms?.some(
        (w) =>
          w.cinemaId !== cinema.id ||
          !Number.isFinite(w.from.getTime()) ||
          (!w.to ? provider !== "MyVue" : !(w.to > w.from)),
      ))
  )
    throw new Error(`Invalid ${provider} programme for cinema ${cinema.id}`);
  catalog.cinemaSourceKeys = { [cinema.id]: nativeCinemaSourceKey(cinema) };
  // Legacy native feeds return the full programme. UK adapters own coverage;
  // absent windows permit upserts but never withdrawals.
  if (!uk) catalog.completeCinemaPrograms = [{ cinemaId: cinema.id, from }];
  catalog.fetchedCinemaIds = [cinema.id];
  return catalog;
};

const fetchConfiguredCinema = (
  provider: NativeProviderName,
  cinema: Cinema,
  vue?: ReturnType<typeof createMyVueClient>,
) => {
  switch (provider) {
    case "MyVue":
      if (
        !cinema.myVueCinemaId ||
        !/^[1-9]\d*$/.test(cinema.myVueCinemaId) ||
        !Number.isSafeInteger(Number(cinema.myVueCinemaId))
      )
        throw new Error("Invalid Vue UK mapping");
      return (vue ?? createMyVueClient()).getMovies(
        cinema.id,
        Number(cinema.myVueCinemaId),
      );
    case "Everyman":
    case "Showcase": {
      const id =
        provider === "Everyman"
          ? cinema.everymanCinemaId
          : cinema.showcaseCinemaId;
      if (!id) throw new Error(`Missing ${provider} mapping`);
      return getWebediaMovies(cinema.id, provider, id);
    }
    case "Picturehouse":
      if (!cinema.picturehouseCinemaId)
        throw new Error("Missing Picturehouse mapping");
      return getPicturehouseMovies(cinema.id, cinema.picturehouseCinemaId);
    case "TheLight":
      if (!cinema.theLightSlug) throw new Error("Missing The Light mapping");
      return getTheLightMovies(cinema.id, cinema.theLightSlug);
    case "Yorck":
      if (!cinema.yorckCinemaId || !cinema.yorckCinemaSlug)
        throw new Error(`Incomplete Yorck mapping for cinema ${cinema.id}`);
      return getYorckMovies(cinema.id, {
        vistaId: cinema.yorckCinemaId,
        slug: cinema.yorckCinemaSlug,
      });
    case "Cinetixx":
      if (!cinema.cinetixxCinemaId)
        throw new Error(`Missing Cinetixx mapping for cinema ${cinema.id}`);
      return getCinetixxMovies(cinema.id, cinema.cinetixxCinemaId);
    case "Cineprog":
      if (!cinema.cineprogBaseUrl)
        throw new Error(`Missing Cineprog mapping for cinema ${cinema.id}`);
      return getCineprogMovies(cinema.id, cinema.cineprogBaseUrl);
    case "UCI":
      if (!cinema.uciCinemaId || !cinema.uciCinemaSlug)
        throw new Error(`Incomplete UCI mapping for cinema ${cinema.id}`);
      return getUciMovies(cinema.id, {
        siteId: cinema.uciCinemaId,
        slug: cinema.uciCinemaSlug,
      });
    case "DieselKino":
      if (!cinema.dieselKinoSlug || cinema.country !== "AUSTRIA")
        throw new Error(`Invalid Diesel Kino mapping for cinema ${cinema.id}`);
      return getDieselKinoMovies(cinema.id, cinema.dieselKinoSlug);
    case "StarMovie":
      if (!cinema.starMovieSlug || cinema.country !== "AUSTRIA")
        throw new Error(`Invalid Star Movie mapping for cinema ${cinema.id}`);
      return getStarMovieMovies(cinema.id, cinema.starMovieSlug);
    case "Megaplex":
      if (!cinema.megaplexSlug || cinema.country !== "AUSTRIA")
        throw new Error(`Invalid Megaplex mapping for cinema ${cinema.id}`);
      return getMegaplexMovies(cinema.id, cinema.megaplexSlug);
  }
};
