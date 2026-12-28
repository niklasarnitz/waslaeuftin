import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { getIrishListings } from "@waslaeuftin/cinema-providers/internal/providers/ireland/listings";

// Official venue slugs -> publicly linked Entertainment.ie programme paths.
// Republic only: Belfast is deliberately not part of this adapter.
const venues: Record<string, { path: string; title: string }> = {
  blanchardstown: {
    path: "dublin/odeon-blanchardstown",
    title: "ODEON Blanchardstown",
  },
  cavan: { path: "cavan/odeon-cavan-town", title: "ODEON Cavan Town" },
  charlestown: { path: "dublin/odeon-charlestown", title: "ODEON Charlestown" },
  coolock: { path: "dublin/odeon-coolock", title: "ODEON Coolock" },
  limerick: {
    path: "limerick/odeon-limerick-castletroy-sc",
    title: "ODEON Limerick, Castletroy SC",
  },
  naas: { path: "kildare/odeon-naas", title: "ODEON Naas" },
  newbridge: {
    path: "kildare/odeon-newbridge-whitewater-sc",
    title: "ODEON Newbridge, Whitewater SC",
  },
  "point-square": {
    path: "dublin/odeon-point-square",
    title: "ODEON Point Square",
  },
  portlaoise: { path: "laois/odeon-portlaoise", title: "ODEON Portlaoise" },
  stillorgan: { path: "dublin/odeon-stillorgan", title: "ODEON Stillorgan" },
  waterford: { path: "waterford/odeon-waterford", title: "ODEON Waterford" },
};

export const getOdeonIeMovies = async (
  cinemaId: number,
  slug: string,
  request: Parameters<typeof getIrishListings>[3] = fetch,
): Promise<ProviderCatalog> => {
  const venue = Object.hasOwn(venues, slug) ? venues[slug] : undefined;
  return getIrishListings(
    cinemaId,
    "OdeonIE",
    venue && {
      ...venue,
      venueBookingUrls: [
        `https://www.odeoncinemas.ie/cinemas/${slug}/`,
        `https://odeoncinemas.ie/cinemas/${slug}/`,
      ],
    },
    request,
  );
};
