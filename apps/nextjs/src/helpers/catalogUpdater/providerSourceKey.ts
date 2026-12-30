import type {
  Cinema,
  ComtradaCineOrderMetadata,
  KinoHeldCinemasMetadata,
} from "@waslaeuftin/db";

/** The configuration used for a request, never re-read after the fetch. */
export const providerSourceKey = (
  provider: string,
  cinema: Cinema & {
    kinoHeldCinemasMetadata?: KinoHeldCinemasMetadata | null;
    comtradaCineOrderMetadata?: ComtradaCineOrderMetadata | null;
    cinemaxxVueCinemasMetadata?: { cinemaId: number } | null;
  },
) =>
  JSON.stringify([
    provider,
    cinema.cineStarCinemaId,
    cinema.cineplexCinemaId,
    cinema.cinfinityCinemaId,
    cinema.cineplexxAtCinemaId,
    cinema.isKinoTicketsExpress,
    cinema.kinoTicketsExpressSlug,
    cinema.dolphinHost,
    cinema.slug,
    cinema.premiumKinoSubdomain,
    cinema.kinoHeldCinemasMetadataId,
    cinema.kinoHeldCinemasMetadata ?? null,
    cinema.comtradaCineOrderMetadataId,
    cinema.comtradaCineOrderMetadata ?? null,
    cinema.cinemaxxVueCinemasMetadataId,
    cinema.cinemaxxVueCinemasMetadata?.cinemaId ?? null,
    cinema.yorckCinemaId,
    cinema.cinetixxCinemaId,
    cinema.cineprogBaseUrl,
    cinema.cineamoCinemaId,
    cinema.uciCinemaId,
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
