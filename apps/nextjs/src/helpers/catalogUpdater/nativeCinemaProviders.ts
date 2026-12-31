import type { Cinema, Prisma } from "@waslaeuftin/db";
import {
  createDanishClient,
  createMyVueClient,
  createTheSpaceClient,
  danishProviders,
  get2TicketsMovies,
  get18TicketsMovies,
  getArcMovies,
  getCineamoMovies,
  getCinebotMovies,
  getCinemaTimesMovies,
  getCineprogMovies,
  getCinetixxMovies,
  getCineworldIeMovies,
  getDieselKinoMovies,
  getDolphinMovies,
  getImcMovies,
  getLiveTicketMovies,
  getMegaplexMovies,
  getMoviesAtMovies,
  getOdeonIeMovies,
  getOmniplexMovies,
  getPalaceMovies,
  getPicturehouseMovies,
  getStarMovieMovies,
  getTheLightMovies,
  getUciItaliaMovies,
  getUciMovies,
  getWebediaMovies,
  getWebticMovies,
  getWelshChainMovies,
  getWelshIndependentMovies,
  getYorckMovies,
  isDanishProvider,
  isIrishVueCinema,
} from "@waslaeuftin/cinema-providers/server";

const italyProviders = [
  "Webtic",
  "18tickets",
  "2Tickets",
  "Cinebot",
  "LiveTicket",
  "TheSpace",
  "UciItalia",
] as const;
export const isItalyProvider = (
  name: string | undefined,
): name is (typeof italyProviders)[number] =>
  italyProviders.some((provider) => provider === name);

export const ukProviders = [
  "MyVue",
  "Everyman",
  "Showcase",
  "Picturehouse",
  "TheLight",
  "OdeonUK",
  "CineworldUK",
  "Merlin",
  "Picturedrome",
  "Reel",
  "WelshIndependent",
] as const;
const irelandFetchers = {
  Omniplex: getOmniplexMovies,
  IMC: getImcMovies,
  Arc: getArcMovies,
  OdeonIE: getOdeonIeMovies,
  MoviesAt: getMoviesAtMovies,
  CineworldIE: getCineworldIeMovies,
};
export type IrelandProvider = keyof typeof irelandFetchers | "MyVue";
export const isIrelandProvider = (
  name: string | undefined,
): name is keyof typeof irelandFetchers =>
  name !== undefined && Object.hasOwn(irelandFetchers, name);
const irelandProviders = Object.keys(irelandFetchers).filter(isIrelandProvider);
export const isEnglishLanguageProvider = (name: string | undefined) =>
  ukProviders.some((provider) => provider === name) || isIrelandProvider(name);

export const nativeProviderNames = [
  "Yorck",
  "Cinetixx",
  "Cineprog",
  "Cineamo",
  "Dolphin",
  "UCI",
  "DieselKino",
  "StarMovie",
  "Megaplex",
  ...italyProviders,
  ...ukProviders,
  ...irelandProviders,
  ...danishProviders,
] as const;
export type NativeProviderName = (typeof nativeProviderNames)[number];

export const noNativeCinemaProvider = {
  yorckCinemaId: null,
  cinetixxCinemaId: null,
  cineprogBaseUrl: null,
  cineamoCinemaId: null,
  dolphinHost: null,
  uciCinemaId: null,
  dieselKinoSlug: null,
  starMovieSlug: null,
  megaplexSlug: null,
  italyProvider: null,
  italyCinemaId: null,
  myVueCinemaId: null,
  everymanCinemaId: null,
  showcaseCinemaId: null,
  picturehouseCinemaId: null,
  theLightSlug: null,
  odeonCinemaId: null,
  cineworldCinemaId: null,
  merlinSlug: null,
  picturedromeSlug: null,
  reelSlug: null,
  welshIndependentSlug: null,
  irelandProvider: null,
  irelandCinemaId: null,
  denmarkProvider: null,
  denmarkCinemaId: null,
} satisfies Prisma.CinemaWhereInput;

export const nativeProviderWhere = {
  Yorck: { yorckCinemaId: { not: null } },
  Cinetixx: { cinetixxCinemaId: { not: null } },
  Cineprog: { cineprogBaseUrl: { not: null } },
  Cineamo: { cineamoCinemaId: { not: null } },
  Dolphin: { dolphinHost: { not: null } },
  UCI: { uciCinemaId: { not: null } },
  DieselKino: { dieselKinoSlug: { not: null } },
  StarMovie: { starMovieSlug: { not: null } },
  Megaplex: { megaplexSlug: { not: null } },
  Webtic: { italyProvider: "Webtic" },
  "18tickets": { italyProvider: "18tickets" },
  "2Tickets": { italyProvider: "2Tickets" },
  Cinebot: { italyProvider: "Cinebot" },
  LiveTicket: { italyProvider: "LiveTicket" },
  TheSpace: { italyProvider: "TheSpace" },
  UciItalia: { italyProvider: "UciItalia" },
  MyVue: { myVueCinemaId: { not: null } },
  Everyman: { everymanCinemaId: { not: null } },
  Showcase: { showcaseCinemaId: { not: null } },
  Picturehouse: { picturehouseCinemaId: { not: null } },
  TheLight: { theLightSlug: { not: null } },
  OdeonUK: { odeonCinemaId: { not: null } },
  CineworldUK: { cineworldCinemaId: { not: null } },
  Merlin: { merlinSlug: { not: null } },
  Picturedrome: { picturedromeSlug: { not: null } },
  Reel: { reelSlug: { not: null } },
  WelshIndependent: { welshIndependentSlug: { not: null } },
  Omniplex: { irelandProvider: "Omniplex" },
  IMC: { irelandProvider: "IMC" },
  Arc: { irelandProvider: "Arc" },
  OdeonIE: { irelandProvider: "OdeonIE" },
  MoviesAt: { irelandProvider: "MoviesAt" },
  CineworldIE: { irelandProvider: "CineworldIE" },
  VueDK: { denmarkProvider: "VueDK" },
  NordiskFilm: { denmarkProvider: "NordiskFilm" },
  MovieHouse: { denmarkProvider: "MovieHouse" },
  Integra: { denmarkProvider: "Integra" },
  EBillet: { denmarkProvider: "EBillet" },
  ProTickets: { denmarkProvider: "ProTickets" },
  AtlasDK: { denmarkProvider: "AtlasDK" },
  Glamsbjerg: { denmarkProvider: "Glamsbjerg" },
  HerlevTeaterbio: { denmarkProvider: "HerlevTeaterbio" },
  DanishLocal: { denmarkProvider: "DanishLocal" },
} satisfies Record<NativeProviderName, Prisma.CinemaWhereInput>;

export const nativeCinemaSourceKey = (cinema: Cinema) =>
  JSON.stringify([
    cinema.country,
    cinema.yorckCinemaId,
    cinema.yorckCinemaSlug,
    cinema.cinetixxCinemaId,
    cinema.cineprogBaseUrl,
    cinema.cineamoCinemaId,
    cinema.dolphinHost,
    cinema.uciCinemaId,
    cinema.uciCinemaSlug,
    cinema.dieselKinoSlug,
    cinema.starMovieSlug,
    cinema.megaplexSlug,
    cinema.italyProvider,
    cinema.italyCinemaId,
    cinema.myVueCinemaId,
    cinema.everymanCinemaId,
    cinema.showcaseCinemaId,
    cinema.picturehouseCinemaId,
    cinema.theLightSlug,
    cinema.odeonCinemaId,
    cinema.cineworldCinemaId,
    cinema.merlinSlug,
    cinema.picturedromeSlug,
    cinema.reelSlug,
    cinema.welshIndependentSlug,
    cinema.irelandProvider,
    cinema.irelandCinemaId,
    cinema.denmarkProvider,
    cinema.denmarkCinemaId,
  ]);

export const fetchNativeCinema = async (
  provider: NativeProviderName,
  cinema: Cinema,
  vue?: ReturnType<typeof createMyVueClient>,
  danishClient?: ReturnType<typeof createDanishClient>,
) => {
  const from = new Date();
  const danish = isDanishProvider(provider);
  if (danish !== (cinema.country === "DENMARK"))
    throw new Error(`Wrong country for ${provider}`);
  const italian = isItalyProvider(provider);
  if (italian !== (cinema.country === "ITALY"))
    throw new Error(`Wrong country for ${provider}`);
  const english = isEnglishLanguageProvider(provider);
  const irish = cinema.country === "IRELAND";
  if (
    irish
      ? provider !== "MyVue" && !isIrelandProvider(provider)
      : isIrelandProvider(provider) ||
        english !== (cinema.country === "UNITED_KINGDOM")
  )
    throw new Error(`Wrong country for ${provider}`);
  const catalog = await fetchConfiguredCinema(
    provider,
    cinema,
    vue,
    danishClient,
  );
  if (
    (english || italian || danish) &&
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
          (!w.to
            ? provider !== "MyVue" && provider !== "EBillet"
            : !(w.to > w.from)),
      ))
  )
    throw new Error(`Invalid ${provider} programme for cinema ${cinema.id}`);
  catalog.cinemaSourceKeys = { [cinema.id]: nativeCinemaSourceKey(cinema) };
  // Legacy native feeds return the full programme. New adapters own coverage;
  // absent windows permit upserts but never withdrawals.
  if (!english && !italian && !danish && provider !== "Dolphin")
    catalog.completeCinemaPrograms = [{ cinemaId: cinema.id, from }];
  // Vue batches both countries into one catalog. Keep the market per listing.
  if (irish || italian || danish) {
    for (const row of [...catalog.movies, ...catalog.showings])
      row.evidence = {
        ...row.evidence,
        releaseMarket: danish ? "DK" : italian ? "IT" : "IE",
      };
  }
  catalog.fetchedCinemaIds = [cinema.id];
  return catalog;
};

const fetchConfiguredCinema = (
  provider: NativeProviderName,
  cinema: Cinema,
  vue?: ReturnType<typeof createMyVueClient>,
  danishClient?: ReturnType<typeof createDanishClient>,
) => {
  if (isDanishProvider(provider)) {
    const id = cinema.denmarkCinemaId;
    if (!id || cinema.denmarkProvider !== provider)
      throw new Error(`Invalid ${provider} mapping`);
    return (danishClient ?? createDanishClient())(provider, cinema.id, id);
  }
  if (isIrelandProvider(provider)) {
    const id = cinema.irelandCinemaId;
    if (!id || cinema.irelandProvider !== provider)
      throw new Error(`Invalid ${provider} mapping`);
    return fetchIrelandProgramme(provider, cinema.id, id);
  }
  switch (provider) {
    case "Webtic":
    case "18tickets":
    case "2Tickets":
    case "Cinebot":
    case "LiveTicket":
    case "UciItalia":
    case "TheSpace": {
      const id = cinema.italyCinemaId;
      if (!id || cinema.italyProvider !== provider)
        throw new Error(`Invalid ${provider} mapping`);
      if (provider === "Webtic") return getWebticMovies(cinema.id, id);
      if (provider === "18tickets") return get18TicketsMovies(cinema.id, id);
      if (provider === "2Tickets") return get2TicketsMovies(cinema.id, id);
      if (provider === "Cinebot") return getCinebotMovies(cinema.id, id);
      if (provider === "LiveTicket") return getLiveTicketMovies(cinema.id, id);
      if (provider === "UciItalia") return getUciItaliaMovies(cinema.id, id);
      if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
        throw new Error("Invalid The Space mapping");
      return (vue ?? createTheSpaceClient()).getMovies(cinema.id, Number(id));
    }
    case "MyVue":
      if (
        !cinema.myVueCinemaId ||
        !/^[1-9]\d*$/.test(cinema.myVueCinemaId) ||
        !Number.isSafeInteger(Number(cinema.myVueCinemaId)) ||
        isIrishVueCinema(Number(cinema.myVueCinemaId)) !==
          (cinema.country === "IRELAND")
      )
        throw new Error("Invalid Vue mapping");
      return (vue ?? createMyVueClient()).getMovies(
        cinema.id,
        Number(cinema.myVueCinemaId),
      );
    case "CineworldUK":
    case "OdeonUK": {
      const id =
        provider === "OdeonUK"
          ? cinema.odeonCinemaId
          : cinema.cineworldCinemaId;
      if (!id) throw new Error(`Missing ${provider} mapping`);
      return getCinemaTimesMovies(cinema.id, provider, id);
    }
    case "WelshIndependent":
      if (cinema.welshIndependentSlug === "haverfordwest")
        return getPalaceMovies(cinema.id);
      if (!cinema.welshIndependentSlug)
        throw new Error("Missing independent cinema mapping");
      return getWelshIndependentMovies(cinema.id, cinema.welshIndependentSlug);
    case "Merlin":
    case "Picturedrome":
    case "Reel": {
      const slug = {
        Merlin: cinema.merlinSlug,
        Picturedrome: cinema.picturedromeSlug,
        Reel: cinema.reelSlug,
      }[provider];
      if (!slug) throw new Error(`Missing ${provider} mapping`);
      return getWelshChainMovies(cinema.id, provider, slug);
    }
    case "Everyman":
    case "Showcase": {
      const id = {
        Everyman: cinema.everymanCinemaId,
        Showcase: cinema.showcaseCinemaId,
      }[provider];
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
    case "Cineamo":
      if (!cinema.cineamoCinemaId || cinema.country !== "GERMANY")
        throw new Error(`Invalid Cineamo mapping for cinema ${cinema.id}`);
      return getCineamoMovies(cinema.id, cinema.cineamoCinemaId);
    case "Dolphin":
      if (!cinema.dolphinHost || cinema.country !== "GERMANY")
        throw new Error(`Invalid Dolphin mapping for cinema ${cinema.id}`);
      return getDolphinMovies(cinema.id, cinema.dolphinHost);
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

export function fetchIrelandProgramme(
  provider: IrelandProvider,
  cinemaId: number,
  id: string,
) {
  if (provider !== "MyVue") return irelandFetchers[provider](cinemaId, id);
  if (!isIrishVueCinema(Number(id))) throw new Error("Not an Irish Vue cinema");
  return createMyVueClient().getMovies(cinemaId, Number(id));
}
