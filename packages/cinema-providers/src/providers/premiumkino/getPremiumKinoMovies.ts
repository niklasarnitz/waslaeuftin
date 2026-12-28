import { load } from "cheerio";
import moment from "moment-timezone";
import xior from "xior";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/internal/ProviderCatalog";
import { type PremiumKinoApiResponse } from "@waslaeuftin/cinema-providers/internal/providers/premiumkino/PremiumKinoTypes";
import { ticketLabels } from "@waslaeuftin/cinema-providers/internal/ticketLabels";

export const getPremiumKinoMovies = async (
  cinemaId: number,
  subdomain: string,
): Promise<ProviderCatalog> => {
  const xiorInstance = xior.create();

  const { data } = await xiorInstance.get<PremiumKinoApiResponse>(
    `https://backend.premiumkino.de/v1/de/${subdomain}/program`,
  );

  if (!data) {
    throw new Error("Could not load PremiumKino movies");
  }

  const httpsUrl = (value: string | undefined) => {
    try {
      const url = new URL(value ?? "");
      return url.protocol === "https:" && !url.username && !url.password
        ? url.href
        : undefined;
    } catch {
      return undefined;
    }
  };
  const filters = data.movieFilterGroups ?? [];
  const movies = data.movies.map((movie) => {
    const namesFor = (role: string) => [
      ...new Set(
        (Array.isArray(movie.casts) ? movie.casts : []).flatMap((credit) =>
          credit?.function === role &&
          typeof credit.name === "string" &&
          credit.name.trim()
            ? [credit.name.trim()]
            : [],
        ),
      ),
    ];
    const cast = namesFor("cast31Actor");
    const start =
      typeof movie.dateStart === "string" ? movie.dateStart.slice(0, 10) : "";
    return {
      name: movie.name,
      cinemaId,
      provider: "PremiumKino",
      providerFilmId: movie.id,
      sourceMetadata: {
        fallback: {
          overview:
            load(
              movie.translations?.find(
                (translation) => translation.language === "Deutsch",
              )?.descLong ?? "",
            )
              .text()
              .trim() || undefined,
          // Relative asset paths need the site's image transformer, not its origin.
          posterUrl: httpsUrl(movie.poster?.src),
          trailerUrl: movie.trailers
            ?.flatMap((trailer) => [
              httpsUrl(trailer.url1080),
              httpsUrl(trailer.url720),
            ])
            .find(Boolean),
          genres:
            filters
              .filter(
                (group) =>
                  group.affects === "movie" &&
                  group.label === "filterGenreGroup",
              )
              .flatMap((group) =>
                group.items
                  .filter((item) => movie.genreIds?.includes(item.value))
                  .map((item) => item.label.trim()),
              )
              .filter(Boolean)
              .join(", ") || undefined,
          certification:
            Number.isInteger(movie.rating) &&
            [0, 6, 12, 16, 18].includes(movie.rating)
              ? `FSK ${movie.rating}`
              : undefined,
        },
      },
      evidence: {
        ...(moment(start, "YYYY-MM-DD", true).isValid()
          ? { catalogReleaseDate: start }
          : {}),
        director: namesFor("cast13Director").join(", ") || undefined,
        ...(cast.length ? { cast } : {}),
        productionYear:
          Number.isInteger(movie.year) &&
          movie.year >= 1800 &&
          movie.year <= 2100
            ? movie.year
            : undefined,
        runtimeMinutes:
          Number.isInteger(movie.minutes) && movie.minutes > 0
            ? movie.minutes
            : undefined,
      },
    };
  });

  const moviesById = new Map(
    movies.map((movie) => [movie.providerFilmId, movie]),
  );

  const showings = data.performances
    .map((performance) => {
      const movie = moviesById.get(performance.movieId);
      if (!movie) {
        throw new Error(
          `Missing PremiumKino movie for performance ${performance.id}`,
        );
      }

      return {
        cinemaId,
        movieName: movie.name,
        provider: movie.provider,
        providerSessionId: String(performance.id),
        providerFilmId: movie.providerFilmId,
        evidence: movie.evidence,
        sourceMetadata: {
          booking: {
            ...(typeof performance.bookable === "boolean"
              ? { bookable: performance.bookable }
              : {}),
            ...(typeof performance.reservable === "boolean"
              ? { reservable: performance.reservable }
              : {}),
            ...(typeof performance.end === "string" &&
            performance.end.trim() &&
            moment
              .tz(performance.end, moment.ISO_8601, true, "Europe/Berlin")
              .isValid()
              ? {
                  endsAt: moment
                    .tz(performance.end, moment.ISO_8601, true, "Europe/Berlin")
                    .format(),
                }
              : {}),
          },
        },
        dateTime: moment.tz(performance.begin, "Europe/Berlin").toDate(),
        bookingUrl: `https://${subdomain}.premiumkino.de/vorstellung/${performance.slug}/${moment.tz(performance.begin, "Europe/Berlin").format("YYYYMMDD")}/${moment.tz(performance.begin, "Europe/Berlin").format("HHmm")}/${performance.id}`,
        showingAdditionalData: [
          `Rating: ${performance.rating}`,
          performance.language,
          ...filters
            .filter(
              (group) =>
                group.affects === "performance" &&
                group.label === "filterVersionGroup",
            )
            .flatMap((group) =>
              group.items
                .filter((item) => performance.filterIds?.includes(item.value))
                .map((item) => item.label),
            ),
          ...(performance.isAssignedSeating === true
            ? ["Nummerierte Plätze"]
            : []),
          ...ticketLabels(
            performance.bookable,
            performance.reservable,
            performance.seatCountLow,
          ),
        ].filter((v): v is string => typeof v === "string" && v.length > 0),
      };
    })
    .filter((showing) => showing !== null)
    .flat();

  return {
    provider: "PremiumKino",
    completeCinemaPrograms: [{ cinemaId, from: new Date() }],
    movies,
    showings,
  };
};
