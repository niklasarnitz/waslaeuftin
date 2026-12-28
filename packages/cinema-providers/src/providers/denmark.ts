import { getEBilletMovies } from "@waslaeuftin/cinema-providers/internal/providers/ebillet/getEBilletMovies";
import { getIntegraMovies } from "@waslaeuftin/cinema-providers/internal/providers/integra/getIntegraMovies";
import { getNordiskFilmMovies } from "@waslaeuftin/cinema-providers/internal/providers/nordisk-film/getNordiskFilmMovies";
import { getWebediaMovies } from "@waslaeuftin/cinema-providers/internal/providers/webedia/getWebediaMovies";

export const danishProviders = [
  "VueDK",
  "NordiskFilm",
  "MovieHouse",
  "Integra",
  "EBillet",
] as const;
type DanishProvider = (typeof danishProviders)[number];

export const isDanishProvider = (
  name: string | undefined,
): name is DanishProvider =>
  danishProviders.some((provider) => provider === name);

export function createDanishClient() {
  const cities: NonNullable<Parameters<typeof getNordiskFilmMovies>[3]> =
    new Map();
  return async (provider: DanishProvider, cinemaId: number, id: string) => {
    switch (provider) {
      case "VueDK":
        return getWebediaMovies(cinemaId, provider, id);
      case "NordiskFilm":
        return getNordiskFilmMovies(cinemaId, id, fetch, cities);
      case "MovieHouse":
      case "Integra":
        return getIntegraMovies(provider, cinemaId, id);
      case "EBillet":
        return getEBilletMovies(cinemaId, id);
    }
  };
}
