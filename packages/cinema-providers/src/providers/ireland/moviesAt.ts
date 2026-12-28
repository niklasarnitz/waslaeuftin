import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { getIrishListings } from "@waslaeuftin/cinema-providers/internal/providers/ireland/listings";

const venues: Record<
  string,
  NonNullable<Parameters<typeof getIrishListings>[2]>
> = {
  dundrum: {
    path: "dublin/movies-at-dundrum",
    title: "Movies @ Dundrum",
    bookingHost: "moviesatdundrum.admit-one.eu",
  },
  swords: {
    path: "dublin/movies-at-swords",
    title: "Movies @ Swords",
    bookingHost: "moviesatswords.admit-one.eu",
  },
  gorey: {
    path: "wexford/movies-at-gorey",
    title: "Movies @ Gorey",
    bookingHost: "moviesatgorey.admit-one.eu",
  },
  dungarvan: {
    path: "waterford/movies-at-dungarvan",
    title: "Movies @ Dungarvan",
    bookingHost: "sgcdungarvan.admit-one.eu",
  },
  "the-square": {
    path: "dublin/movies-at-the-square",
    title: "Movies @ The Square",
    bookingHost: "moviesatthesquare.admit-one.eu",
  },
};

export const getMoviesAtMovies = async (
  cinemaId: number,
  slug: string,
  request: Parameters<typeof getIrishListings>[3] = fetch,
): Promise<ProviderCatalog> =>
  getIrishListings(
    cinemaId,
    "MoviesAt",
    Object.hasOwn(venues, slug) ? venues[slug] : undefined,
    request,
  );
